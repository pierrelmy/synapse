use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
pub struct CloudChange {
    pub record: String,
    pub version: String,
    pub revision: Option<String>,
    pub device: Option<String>,
}

#[derive(Deserialize)]
pub struct Response {
    pub error: Option<String>,
    pub scope: Option<String>,
    pub cursor: Option<String>,
    pub version: Option<String>,
    pub more: Option<bool>,
    pub changes: Option<Vec<CloudChange>>,
    pub scheduled: Option<u32>,
    #[cfg(target_os = "ios")]
    pub exported: Option<bool>,
}

pub fn invoke(input: Value) -> Result<Response, String> {
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    {
        use std::ffi::{CStr, CString, c_char};
        unsafe extern "C" {
            fn synapse_service(input: *const c_char) -> *mut c_char;
            fn synapse_free_service_response(input: *mut c_char);
        }

        let input = CString::new(input.to_string()).map_err(|_| "invalid")?;
        // Swift owns the output allocation until it is released through the paired function.
        let output = unsafe { synapse_service(input.as_ptr()) };
        if output.is_null() {
            return Err("temporary".into());
        }
        let parsed: Result<Response, _> = unsafe {
            let parsed = serde_json::from_slice(CStr::from_ptr(output).to_bytes());
            synapse_free_service_response(output);
            parsed
        };
        let response = parsed.map_err(|_| "invalid")?;
        if let Some(error) = response.error {
            return Err(error);
        }
        Ok(response)
    }
    #[cfg(not(any(target_os = "ios", target_os = "macos")))]
    {
        let _ = input;
        Err("unconfigured".into())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn native_reminder_preflight_rejects_past_dates_without_prompting() {
        let request = |due| {
            json!({"operation":"validate_reminder","reminders":[{
                "id":"synthetic", "title":"Test", "project":"Synapse QA", "due":due, "days":1
            }]})
        };
        assert!(invoke(request("2090-01-02")).is_ok());
        assert!(matches!(invoke(request("2000-01-02")), Err(code) if code == "reminder_past"));
    }

    #[test]
    fn unsigned_binary_never_starts_cloud_exchange() {
        assert!(
            matches!(invoke(json!({"operation":"cloud_pull","scope":"synthetic"})), Err(code) if code == "unconfigured")
        );
    }
}
