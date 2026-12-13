fn main() {
    println!("cargo:rerun-if-env-changed=SENTRA_PLATFORM_LIB_DIR");
    // Unit tests use a deterministic Rust adapter, without linking OS input.
    // Normal builds require the separately built C++ operating-system shim.
    if let Some(directory) = std::env::var_os("SENTRA_PLATFORM_LIB_DIR") {
        println!(
            "cargo:rustc-link-search=native={}",
            std::path::PathBuf::from(directory).display()
        );
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-rpath,@loader_path");
        println!("cargo:rustc-cdylib-link-arg=-Wl,-install_name,@rpath/libSentraMacro.dylib");
    } else if std::env::var("CARGO_CFG_TARGET_FAMILY").as_deref() == Ok("unix") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-rpath,$ORIGIN");
    }
}
