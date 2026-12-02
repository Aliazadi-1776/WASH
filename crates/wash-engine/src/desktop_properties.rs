//! Windows copies these strings into the window/shortcut property store.
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::core::PWSTR;

pub fn set_text(
    store: &IPropertyStore,
    key: &PROPERTYKEY,
    text: &str,
) -> windows::core::Result<()> {
    let mut wide: Vec<u16> = text.encode_utf16().chain(Some(0)).collect();
    let mut value = PROPVARIANT::default();
    // SAFETY: the active union is VT_LPWSTR, and the NUL-terminated allocation
    // remains valid throughout SetValue, which copies it. This PROPVARIANT only
    // borrows Rust memory; do not call PropVariantClear on it.
    unsafe {
        (*value.Anonymous.Anonymous).vt = VT_LPWSTR;
        (*value.Anonymous.Anonymous).Anonymous.pwszVal = PWSTR(wide.as_mut_ptr());
        store.SetValue(key, &value)
    }
}
