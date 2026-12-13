#include "sentra_inference.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <stdexcept>
#include <unordered_map>
#include <vector>

#ifdef SENTRA_MACRO_ONNX
#include <onnxruntime_cxx_api.h>
#if defined(__APPLE__)
#include <CommonCrypto/CommonDigest.h>
#elif defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <bcrypt.h>
#endif
#endif

namespace {
void message(char* output, size_t capacity, const char* text) {
    if (!output || !capacity) return;
    const size_t length = std::min(capacity-1, std::strlen(text));
    std::memcpy(output,text,length);
    output[length]='\0';
}
int unavailable(char* output, size_t capacity) {
    message(output,capacity,"ONNX inference is unavailable. Build with SENTRA_MACRO_ONNX and a licensed ONNX Runtime installation, then load a verified model.");
    return -1;
}
#ifdef SENTRA_MACRO_ONNX
struct Config {
    uint32_t width, height, classes;
    bool objectness;
    float confidence, nms;
    bool operator==(const Config&) const = default;
};
struct Model {
    std::unique_ptr<Ort::Session> session;
    Config config;
    std::string input_name, output_name;
    std::vector<float> input;
};
Ort::Env environment{ORT_LOGGING_LEVEL_WARNING,"SentraMacro"};
std::mutex models_mutex;
std::mutex inference_mutex;
std::unordered_map<uint64_t,std::shared_ptr<Model>> handles;
std::unordered_map<std::string,std::weak_ptr<Model>> shared_models;
uint64_t next_handle=1;
constexpr uintmax_t max_model_bytes=512ULL*1024*1024;

std::string digest(const std::filesystem::path& path) {
    std::ifstream input(path,std::ios::binary);
    if (!input) throw std::runtime_error("The model file cannot be read.");
    std::vector<char> buffer(128*1024);
    unsigned char hash[32]{};
#if defined(__APPLE__)
    CC_SHA256_CTX context;
    CC_SHA256_Init(&context);
    while (input) {
        input.read(buffer.data(),buffer.size());
        CC_SHA256_Update(&context,buffer.data(),static_cast<CC_LONG>(input.gcount()));
    }
    if (!input.eof()) throw std::runtime_error("The model could not be hashed completely.");
    CC_SHA256_Final(hash,&context);
#elif defined(_WIN32)
    BCRYPT_ALG_HANDLE algorithm=nullptr;
    BCRYPT_HASH_HANDLE state=nullptr;
    if (BCryptOpenAlgorithmProvider(&algorithm,BCRYPT_SHA256_ALGORITHM,nullptr,0)<0) throw std::runtime_error("Windows SHA-256 is unavailable.");
    struct Cleanup {
        BCRYPT_ALG_HANDLE& algorithm;
        BCRYPT_HASH_HANDLE& state;
        ~Cleanup() { if (state) BCryptDestroyHash(state); if (algorithm) BCryptCloseAlgorithmProvider(algorithm,0); }
    } cleanup{algorithm,state};
    if (BCryptCreateHash(algorithm,&state,nullptr,0,nullptr,0,0)<0) throw std::runtime_error("Windows could not initialize model hashing.");
    while (input) {
        input.read(buffer.data(),buffer.size());
        if (BCryptHashData(state,reinterpret_cast<PUCHAR>(buffer.data()),static_cast<ULONG>(input.gcount()),0)<0) throw std::runtime_error("Windows could not hash the model.");
    }
    if (!input.eof() || BCryptFinishHash(state,hash,sizeof(hash),0)<0) throw std::runtime_error("The model could not be hashed completely.");
#else
    throw std::runtime_error("Native model integrity verification is unavailable on this operating system.");
#endif
    constexpr char hex[]="0123456789abcdef";
    std::string result(64,'0');
    for (size_t i=0;i<32;++i) { result[i*2]=hex[hash[i]>>4]; result[i*2+1]=hex[hash[i]&15]; }
    return result;
}
float overlap(const SMDetection& first,const SMDetection& second) {
    const float x=std::max(first.x,second.x), y=std::max(first.y,second.y);
    const float width=std::max(0.0f,std::min(first.x+first.width,second.x+second.width)-x);
    const float height=std::max(0.0f,std::min(first.y+first.height,second.y+second.height)-y);
    const float common=width*height;
    const float total=first.width*first.height+second.width*second.height-common;
    return total>0 ? common/total : 0;
}
#endif
}

extern "C" {
int sm_inference_available(void) {
#ifdef SENTRA_MACRO_ONNX
    return 1;
#else
    return 0;
#endif
}
uint64_t sm_model_load(const char* path,const char* sha256,uint32_t width,uint32_t height,
    uint32_t classes,uint32_t objectness,float confidence,float nms,char* error,size_t capacity) {
#ifndef SENTRA_MACRO_ONNX
    (void)path;(void)sha256;(void)width;(void)height;(void)classes;(void)objectness;(void)confidence;(void)nms;
    unavailable(error,capacity);
    return 0;
#else
    try {
        if (!path || !*path || !sha256 || std::strlen(sha256)!=64) throw std::runtime_error("Provide a model path and SHA-256 digest.");
        const std::string expected(sha256);
        if (!std::all_of(expected.begin(),expected.end(),[](char value) { return (value>='0'&&value<='9')||(value>='a'&&value<='f'); })) throw std::runtime_error("Model SHA-256 must contain 64 lowercase hexadecimal characters.");
        if (width<32 || height<32 || width>1536 || height>1536 || !classes || classes>512 || objectness>1
            || !std::isfinite(confidence) || confidence<=0 || confidence>1 || !std::isfinite(nms) || nms<=0 || nms>1) throw std::runtime_error("Invalid detector dimensions, classes, or thresholds.");
        const auto file=std::filesystem::canonical(std::filesystem::u8path(path));
        if (!std::filesystem::is_regular_file(file) || std::filesystem::file_size(file)>max_model_bytes) throw std::runtime_error("Provide a regular ONNX model file no larger than 512 MiB.");
        if (digest(file)!=expected) throw std::runtime_error("Model SHA-256 verification failed. The model was not loaded.");
        std::lock_guard lock(models_mutex);
        if (handles.size()>=64) throw std::runtime_error("Too many model handles are open.");
        const Config config{width,height,classes,objectness!=0,confidence,nms};
        auto shared=shared_models[expected].lock();
        if (shared && !(shared->config==config)) throw std::runtime_error("This model is already loaded with different detector settings. Close its other handles first.");
        if (!shared) {
            size_t active=0;
            for (auto it=shared_models.begin();it!=shared_models.end();) {
                if (it->second.expired()) it=shared_models.erase(it);
                else { ++active; ++it; }
            }
            if (active>=4) throw std::runtime_error("The shared inference engine permits at most four resident models.");
            shared=std::make_shared<Model>();
            shared->config=config;
            Ort::SessionOptions options;
            options.SetIntraOpNumThreads(1);
            options.SetInterOpNumThreads(1);
            options.SetExecutionMode(ExecutionMode::ORT_SEQUENTIAL);
            options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
            options.DisableCpuMemArena();
            shared->session=std::make_unique<Ort::Session>(environment,file.c_str(),options);
            if (digest(file)!=expected) throw std::runtime_error("The model changed while loading and was rejected.");
            if (shared->session->GetInputCount()!=1 || shared->session->GetOutputCount()<1) throw std::runtime_error("This adapter requires a single-image detector model.");
            auto input_type=shared->session->GetInputTypeInfo(0);
            auto input_info=input_type.GetTensorTypeAndShapeInfo();
            const auto input_shape=input_info.GetShape();
            if (input_info.GetElementType()!=ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT || input_shape.size()!=4
                || (input_shape[0]!=1 && input_shape[0]!=-1) || input_shape[1]!=3
                || (input_shape[2]!=height && input_shape[2]!=-1) || (input_shape[3]!=width && input_shape[3]!=-1)) throw std::runtime_error("Detector input must be float32 NCHW RGB with the configured dimensions.");
            auto output_type=shared->session->GetOutputTypeInfo(0);
            auto output_info=output_type.GetTensorTypeAndShapeInfo();
            if (output_info.GetElementType()!=ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT || output_info.GetShape().size()!=3) throw std::runtime_error("Detector output must be float32 YOLO BCN or BNC.");
            Ort::AllocatorWithDefaultOptions allocator;
            shared->input_name=shared->session->GetInputNameAllocated(0,allocator).get();
            shared->output_name=shared->session->GetOutputNameAllocated(0,allocator).get();
            shared->input.resize(static_cast<size_t>(width)*height*3);
            shared_models[expected]=shared;
        }
        const uint64_t id=next_handle++;
        handles.emplace(id,std::move(shared));
        message(error,capacity,"");
        return id;
    } catch (const std::exception& exception) { message(error,capacity,exception.what()); return 0; }
    catch (...) { message(error,capacity,"The native model loader failed."); return 0; }
#endif
}
void sm_model_destroy(uint64_t id) {
#ifdef SENTRA_MACRO_ONNX
    std::lock_guard lock(models_mutex);
    handles.erase(id);
#else
    (void)id;
#endif
}
int sm_infer(uint64_t id,const uint8_t* bgra,uint32_t width,uint32_t height,uint32_t stride,
    uint64_t client,uint64_t timestamp,SMDetection* detections,size_t capacity,size_t* count,
    SMInferenceFrame* frame,char* error,size_t error_capacity) {
    if (count) *count=0;
    if (frame) *frame={};
#ifndef SENTRA_MACRO_ONNX
    (void)id;(void)bgra;(void)width;(void)height;(void)stride;(void)client;(void)timestamp;(void)detections;(void)capacity;
    return unavailable(error,error_capacity);
#else
    try {
        if (!count || !frame || !bgra || !detections || !capacity || capacity>SM_MAX_DETECTIONS || !client || !timestamp
            || !width || !height || width>8192 || height>8192 || stride<width*4 || stride>8192*4) throw std::runtime_error("Invalid frame, output buffer, client identity, or acquisition timestamp.");
        std::shared_ptr<Model> model;
        {
            std::lock_guard lock(models_mutex);
            auto found=handles.find(id);
            if (found==handles.end()) throw std::runtime_error("The selected model handle is unavailable.");
            model=found->second;
        }
        std::unique_lock worker(inference_mutex,std::try_to_lock);
        if (!worker.owns_lock()) throw std::runtime_error("The shared inference worker is busy. Drop this frame and retry with a fresh capture.");
        const auto began=std::chrono::steady_clock::now();
        const auto& config=model->config;
        const float scale=std::min(static_cast<float>(config.width)/width,static_cast<float>(config.height)/height);
        const uint32_t resized_width=std::max(1u,static_cast<uint32_t>(std::lround(width*scale)));
        const uint32_t resized_height=std::max(1u,static_cast<uint32_t>(std::lround(height*scale)));
        const uint32_t left=(config.width-resized_width)/2, top=(config.height-resized_height)/2;
        const size_t plane=static_cast<size_t>(config.width)*config.height;
        std::fill(model->input.begin(),model->input.end(),114.0f/255.0f);
        for (uint32_t y=0;y<resized_height;++y) {
            const uint32_t source_y=std::min(height-1,static_cast<uint32_t>(y/scale));
            for (uint32_t x=0;x<resized_width;++x) {
                const uint32_t source_x=std::min(width-1,static_cast<uint32_t>(x/scale));
                const uint8_t* pixel=bgra+static_cast<size_t>(source_y)*stride+source_x*4;
                const size_t destination=static_cast<size_t>(y+top)*config.width+x+left;
                model->input[destination]=pixel[2]/255.0f;
                model->input[plane+destination]=pixel[1]/255.0f;
                model->input[2*plane+destination]=pixel[0]/255.0f;
            }
        }
        const std::array<int64_t,4> shape{1,3,config.height,config.width};
        auto memory=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        auto input=Ort::Value::CreateTensor<float>(memory,model->input.data(),model->input.size(),shape.data(),shape.size());
        const char* input_names[]={model->input_name.c_str()};
        const char* output_names[]={model->output_name.c_str()};
        auto output=model->session->Run(Ort::RunOptions{nullptr},input_names,&input,1,output_names,1);
        auto information=output[0].GetTensorTypeAndShapeInfo();
        const auto output_shape=information.GetShape();
        const int64_t channels=4+config.classes+(config.objectness?1:0);
        if (output_shape.size()!=3 || output_shape[0]!=1 || information.GetElementCount()>4*1024*1024) throw std::runtime_error("The model returned unsupported detector dimensions.");
        const bool channel_first=output_shape[1]==channels;
        if (!channel_first && output_shape[2]!=channels) throw std::runtime_error("The detector class count does not match the configured model.");
        const int64_t candidates=channel_first?output_shape[2]:output_shape[1];
        if (candidates<0 || candidates>100000) throw std::runtime_error("The detector returned too many candidate boxes.");
        const float* values=output[0].GetTensorData<float>();
        const auto value=[&](int64_t box,int64_t channel) { return channel_first?values[channel*candidates+box]:values[box*channels+channel]; };
        std::vector<SMDetection> boxes;
        boxes.reserve(std::min<int64_t>(candidates,SM_MAX_DETECTIONS*8));
        for (int64_t box=0;box<candidates;++box) {
            const uint32_t first_class=config.objectness?5:4;
            float score=0;
            uint32_t best_class=0;
            for (uint32_t category=0;category<config.classes;++category) {
                const float current=value(box,first_class+category);
                if (std::isfinite(current) && current>score) { score=current; best_class=category; }
            }
            if (config.objectness) score*=value(box,4);
            if (!std::isfinite(score) || score<config.confidence || score>1) continue;
            const float center_x=value(box,0), center_y=value(box,1), box_width=value(box,2), box_height=value(box,3);
            if (!std::isfinite(center_x)||!std::isfinite(center_y)||!std::isfinite(box_width)||!std::isfinite(box_height)||box_width<=0||box_height<=0) continue;
            const float x=std::clamp((center_x-box_width/2-left)/scale,0.0f,static_cast<float>(width));
            const float y=std::clamp((center_y-box_height/2-top)/scale,0.0f,static_cast<float>(height));
            const float right=std::clamp((center_x+box_width/2-left)/scale,0.0f,static_cast<float>(width));
            const float bottom=std::clamp((center_y+box_height/2-top)/scale,0.0f,static_cast<float>(height));
            if (right<=x || bottom<=y) continue;
            boxes.push_back({client,timestamp,best_class,score,x,y,right-x,bottom-y});
        }
        std::sort(boxes.begin(),boxes.end(),[](const auto& first,const auto& second) { return first.confidence>second.confidence; });
        std::vector<SMDetection> selected;
        selected.reserve(std::min(capacity,boxes.size()));
        bool truncated=false;
        for (const auto& box:boxes) {
            const bool suppressed=std::any_of(selected.begin(),selected.end(),[&](const auto& accepted) { return accepted.class_id==box.class_id && overlap(accepted,box)>config.nms; });
            if (suppressed) continue;
            if (selected.size()==capacity) { truncated=true; break; }
            selected.push_back(box);
        }
        std::copy(selected.begin(),selected.end(),detections);
        *count=selected.size();
        *frame={client,timestamp,static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-began).count()),width,height,truncated?1u:0u,0};
        message(error,error_capacity,"");
        return 0;
    } catch (const std::exception& exception) { message(error,error_capacity,exception.what()); return -1; }
    catch (...) { message(error,error_capacity,"The native detector failed."); return -1; }
#endif
}
}
