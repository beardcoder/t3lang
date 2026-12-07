use std::env;
use std::path::Path;
use std::process::Command;

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_apple_ai_helper();
    }
    tauri_build::build()
}

/// Compile the Apple Intelligence sidecar (swift/apple-ai.swift) for the target being built.
/// tauri.macos.conf.json bundles it; it must exist before tauri_build runs.
fn build_apple_ai_helper() {
    let target = env::var("TARGET").unwrap();
    let arch = if target.starts_with("aarch64") {
        "arm64"
    } else {
        "x86_64"
    };
    let out = format!("binaries/apple-ai-{target}");
    println!("cargo:rerun-if-changed=swift/apple-ai.swift");
    println!("cargo:rerun-if-changed={out}");
    std::fs::create_dir_all("binaries").unwrap();
    let ok = Command::new("xcrun")
        .args(["swiftc", "-parse-as-library", "-O", "-target"])
        .arg(format!("{arch}-apple-macos10.15"))
        .args(["swift/apple-ai.swift", "-o", &out])
        .status()
        .expect("Xcode (xcrun swiftc) is needed to build the Apple Intelligence helper")
        .success();
    assert!(ok, "compiling swift/apple-ai.swift failed");

    // `tauri build --target universal-apple-darwin` looks for a universal sidecar.
    let (arm, x86) = (
        "binaries/apple-ai-aarch64-apple-darwin",
        "binaries/apple-ai-x86_64-apple-darwin",
    );
    if Path::new(arm).exists() && Path::new(x86).exists() {
        let _ = Command::new("lipo")
            .args([
                "-create",
                arm,
                x86,
                "-output",
                "binaries/apple-ai-universal-apple-darwin",
            ])
            .status();
    }
}
