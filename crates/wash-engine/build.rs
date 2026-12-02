fn main() {
    println!("cargo:rerun-if-changed=../../assets/wash.ico");
    #[cfg(windows)]
    winresource::WindowsResource::new()
        .set_icon("../../assets/wash.ico")
        .set("FileDescription", "WASH SSH Workspace")
        .set("ProductName", "WASH")
        .append_rc_content("STRINGTABLE\nBEGIN\n101 \"WASH\"\nEND\n")
        .compile()
        .expect("compile the WASH application icon");
}
