fn main() {
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_some() {
        build_macro_engine();
        tauri_build::build();
    }
}

fn build_macro_engine() {
    use std::{env, fs, path::PathBuf, process::Command};
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let source = manifest.join("../native/macro");
    let target = env::var("TARGET").unwrap();
    let build = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("macro");
    println!("cargo:rerun-if-changed={}", source.display());
    println!("cargo:rerun-if-env-changed=CMAKE_TOOLCHAIN_FILE");
    for variable in [
        "SENTRA_MACRO_ONNX",
        "ONNXRUNTIME_INCLUDE_DIR",
        "ONNXRUNTIME_LIBRARY",
    ] {
        println!("cargo:rerun-if-env-changed={variable}");
    }
    let mut configure = Command::new("cmake");
    configure
        .args(["-S"])
        .arg(&source)
        .arg("-B")
        .arg(&build)
        .args([
            "-DCMAKE_BUILD_TYPE=Release",
            "-DSENTRA_MACRO_TESTS=OFF",
            "-DSENTRA_PLATFORM_ONLY=OFF",
        ]);
    let onnx = env::var("SENTRA_MACRO_ONNX").as_deref() == Ok("1");
    configure.arg(if onnx {
        "-DSENTRA_MACRO_ONNX=ON"
    } else {
        "-DSENTRA_MACRO_ONNX=OFF"
    });
    for variable in ["ONNXRUNTIME_INCLUDE_DIR", "ONNXRUNTIME_LIBRARY"] {
        if let Ok(value) = env::var(variable) {
            configure.arg(format!("-D{variable}={value}"));
        }
    }
    if target.contains("apple-darwin") {
        configure.arg(if target.starts_with("aarch64") {
            "-DCMAKE_OSX_ARCHITECTURES=arm64"
        } else {
            "-DCMAKE_OSX_ARCHITECTURES=x86_64"
        });
    }
    if let Some(toolchain) = env::var_os("CMAKE_TOOLCHAIN_FILE") {
        configure.arg(format!(
            "-DCMAKE_TOOLCHAIN_FILE={}",
            PathBuf::from(toolchain).display()
        ));
    } else if target != env::var("HOST").unwrap() && !target.contains("apple-darwin") {
        panic!("Cross compiling the macro engine requires CMAKE_TOOLCHAIN_FILE for {target}");
    }
    assert!(
        configure
            .status()
            .expect("CMake is required to build Sentra's native macro engine")
            .success(),
        "Native macro configuration failed"
    );
    assert!(
        Command::new("cmake")
            .arg("--build")
            .arg(&build)
            .args(["--config", "Release", "--parallel", "2"])
            .status()
            .expect("Could not run CMake")
            .success(),
        "Native macro compilation failed"
    );
    let filename = if target.contains("windows") {
        "SentraMacro.dll"
    } else if target.contains("apple") {
        "libSentraMacro.dylib"
    } else {
        "libSentraMacro.so"
    };
    let compiled = [build.join(filename), build.join("Release").join(filename)]
        .into_iter()
        .find(|path| path.is_file())
        .expect("Native C++ macro library was not produced");
    let directory = manifest.join("native").join(&target);
    fs::create_dir_all(&directory).expect("Could not create the native library directory");
    let destination = directory.join(filename);
    fs::copy(compiled, &destination).expect("Could not package the native macro library");
    // Previous builds used a separate adapter beside the Rust reference
    // runtime. Keep that generated artifact out of the production bundle.
    let obsolete_adapter = directory.join(if target.contains("windows") {
        "SentraPlatform.dll"
    } else if target.contains("apple") {
        "libSentraPlatform.dylib"
    } else {
        "libSentraPlatform.so"
    });
    match fs::remove_file(obsolete_adapter) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => panic!("Could not remove the obsolete native adapter: {error}"),
    }
    if onnx {
        let sdk_library = PathBuf::from(
            env::var_os("ONNXRUNTIME_LIBRARY")
                .expect("Set ONNXRUNTIME_LIBRARY when enabling ONNX Runtime"),
        );
        let runtime = if target.contains("windows") {
            let parent = sdk_library.parent().unwrap();
            [
                parent.join("onnxruntime.dll"),
                parent
                    .parent()
                    .unwrap_or(parent)
                    .join("bin/onnxruntime.dll"),
            ]
            .into_iter()
            .find(|path| path.is_file())
            .expect("The ONNX Runtime DLL is missing from the supplied SDK")
        } else {
            sdk_library
                .canonicalize()
                .expect("The ONNX Runtime shared library is missing")
        };
        let runtime_name = runtime.file_name().unwrap();
        fs::copy(&runtime, directory.join(runtime_name)).expect("Could not package ONNX Runtime");
        if target.contains("apple-darwin") {
            let dependencies = Command::new("otool")
                .arg("-L")
                .arg(&destination)
                .output()
                .expect("Could not inspect native library dependencies");
            for line in String::from_utf8_lossy(&dependencies.stdout)
                .lines()
                .skip(1)
            {
                if let Some(dependency) = line
                    .split_whitespace()
                    .next()
                    .filter(|name| name.contains("onnxruntime"))
                {
                    assert!(
                        Command::new("install_name_tool")
                            .arg("-change")
                            .arg(dependency)
                            .arg(format!("@loader_path/{}", runtime_name.to_string_lossy()))
                            .arg(&destination)
                            .status()
                            .expect("Could not set the packaged ONNX Runtime path")
                            .success()
                    );
                }
            }
        }
        if target.contains("windows") {
            let provider = runtime
                .parent()
                .unwrap()
                .join("onnxruntime_providers_shared.dll");
            if provider.is_file() {
                fs::copy(provider, directory.join("onnxruntime_providers_shared.dll"))
                    .expect("Could not package the ONNX provider library");
            }
        }
        let sdk_root = sdk_library
            .parent()
            .unwrap()
            .parent()
            .unwrap_or(sdk_library.parent().unwrap());
        let license = [sdk_root.join("LICENSE"), sdk_root.join("LICENSE.txt")]
            .into_iter()
            .find(|path| path.is_file())
            .expect("Include the ONNX Runtime SDK LICENSE with the supplied library");
        fs::copy(license, directory.join("ONNXRUNTIME-LICENSE.txt"))
            .expect("Could not package the ONNX Runtime license");
    }
    println!(
        "cargo:rustc-env=SENTRA_MACRO_LIBRARY={}",
        destination.display()
    );
    println!("cargo:rustc-env=SENTRA_MACRO_RELATIVE=native/{target}/{filename}");
}
