use serde::Serialize;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    NotConfigured,
    Available,
    NoAccount,
    Restricted,
    TemporarilyUnavailable,
    Unknown,
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
unsafe extern "C" {
    fn synapse_cloudkit_account_status() -> i32;
}

pub fn account_status() -> AccountStatus {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        // The Swift function accepts no pointers and returns an integer by value.
        match unsafe { synapse_cloudkit_account_status() } {
            0 => AccountStatus::NotConfigured,
            1 => AccountStatus::Available,
            2 => AccountStatus::NoAccount,
            3 => AccountStatus::Restricted,
            4 => AccountStatus::TemporarilyUnavailable,
            _ => AccountStatus::Unknown,
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    AccountStatus::NotConfigured
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn unconfigured_binary_reports_local_only_without_contacting_icloud() {
        assert_eq!(account_status(), AccountStatus::NotConfigured);
        assert_eq!(
            serde_json::to_value(account_status()).unwrap(),
            "not_configured"
        );
    }
}
