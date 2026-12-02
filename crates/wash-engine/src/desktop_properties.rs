//! Owned property values use the Windows allocator and its matching destructor.
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;

pub fn set_text(
    store: &IPropertyStore,
    key: &PROPERTYKEY,
    text: &str,
) -> windows::core::Result<()> {
    let value = PROPVARIANT::from(text);
    // SAFETY: the binding owns the BSTR through this call and releases it with
    // PropVariantClear. SetValue copies the value into the property store.
    unsafe { store.SetValue(key, &value) }
}
