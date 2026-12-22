use std::env;
use std::process::Command;

fn main() {
    let manifest_dir =
        env::var_os("CARGO_MANIFEST_DIR").expect("Cargo did not provide CARGO_MANIFEST_DIR");

    for path in [
        "build.rs",
        "frontend/src",
        "package.json",
        "package-lock.json",
        "scripts/clean-frontend.mjs",
        "scripts/remove-type-output.mjs",
        "tsconfig.json",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }

    let status = Command::new("npm")
        .args(["run", "compile:frontend"])
        .current_dir(manifest_dir)
        .status()
        .expect("could not start npm; install Node.js and run `npm ci` first");

    if !status.success() {
        panic!("frontend compilation failed; see the npm output above");
    }
}
