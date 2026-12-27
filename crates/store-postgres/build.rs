fn main() {
    // SQLx embeds existing files, but stable Rust cannot discover a newly
    // appended migration from the previous macro expansion alone.
    println!("cargo:rerun-if-changed=../../migrations/postgres");
    println!("cargo:rerun-if-changed=../../migrations/checksums.json");
}
