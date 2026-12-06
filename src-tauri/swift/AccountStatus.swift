import CloudKit
import Dispatch
import Foundation
import os

#if os(macOS)
import Security
#endif

// These values are part of the C ABI consumed by platform/cloudkit.rs.
private enum SynapseAccountStatus: Int32, Sendable {
    case notConfigured = 0
    case available = 1
    case noAccount = 2
    case restricted = 3
    case temporarilyUnavailable = 4
    case unknown = 5
}

func cloudKitSetting(_ suffix: String) -> String? {
    let current = Bundle.main.object(forInfoDictionaryKey: "SynapseCloudKit\(suffix)") as? String
    // Existing signed builds may still supply the original Info.plist keys.
    return current ?? Bundle.main.object(forInfoDictionaryKey: "NexusCloudKit\(suffix)") as? String
}

func configuredContainer() -> String? {
    guard let identifier = cloudKitSetting("Container"),
          identifier.hasPrefix("iCloud."),
          identifier.count > "iCloud.".count
    else {
        return nil
    }

    #if os(macOS)
    guard let task = SecTaskCreateFromSelf(nil),
          let identifiers = SecTaskCopyValueForEntitlement(
              task, "com.apple.developer.icloud-container-identifiers" as CFString, nil
          ) as? [String],
          identifiers.contains(identifier),
          let services = SecTaskCopyValueForEntitlement(
              task, "com.apple.developer.icloud-services" as CFString, nil
          ) as? [String],
          services.contains("CloudKit")
    else {
        return nil
    }
    #endif

    return identifier
}

@_cdecl("synapse_cloudkit_account_status")
public func synapseCloudKitAccountStatus() -> Int32 {
    guard let identifier = configuredContainer() else {
        return SynapseAccountStatus.notConfigured.rawValue
    }

    // Rust invokes this on a blocking worker. CloudKit can call back after the
    // deadline, so the closure owns its result and never references Rust memory.
    let result = OSAllocatedUnfairLock(initialState: SynapseAccountStatus.unknown)
    let completed = DispatchSemaphore(value: 0)

    CKContainer(identifier: identifier).accountStatus { status, error in
        let mapped: SynapseAccountStatus
        if let cloudError = error as? CKError {
            switch cloudError.code {
            case .missingEntitlement, .badContainer:
                mapped = .notConfigured
            case .notAuthenticated:
                mapped = .noAccount
            case .networkUnavailable, .networkFailure, .serviceUnavailable, .accountTemporarilyUnavailable:
                mapped = .temporarilyUnavailable
            default:
                mapped = .unknown
            }
        } else if error != nil {
            mapped = .unknown
        } else {
            switch status {
            case .available: mapped = .available
            case .noAccount: mapped = .noAccount
            case .restricted: mapped = .restricted
            case .temporarilyUnavailable: mapped = .temporarilyUnavailable
            case .couldNotDetermine: mapped = .unknown
            @unknown default: mapped = .unknown
            }
        }
        result.withLock { $0 = mapped }
        completed.signal()
    }

    guard completed.wait(timeout: .now() + .seconds(8)) == .success else {
        return SynapseAccountStatus.temporarilyUnavailable.rawValue
    }
    return result.withLock { $0.rawValue }
}
