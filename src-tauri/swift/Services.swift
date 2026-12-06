import CloudKit
import Dispatch
import Foundation
import UserNotifications
import os
#if os(iOS)
import UIKit
import QuickLook
#elseif os(macOS)
import AppKit
import Quartz
#endif

private struct Reminder: Decodable {
    let id: String
    let title: String
    let project: String
    let due: String?
    let days: Int?
    let timestamp: Int64?
    let body: String?
}

private enum ServiceError: Error {
    case invalid, unconfigured, accountChanged, notificationsDenied, reminderPast, conflict, cursorExpired
}

private struct Request: Decodable {
    let operation: String
    let filePath: String?
    let fileName: String?
    let reminders: [Reminder]?
    let scope: String?
    let cursor: String?
    let baseVersion: String?
    let revision: String?
    let device: String?
    let recordName: String?
    let record: String?
}

private struct CloudChange: Encodable {
    let record: String
    let version: String
    let revision: String?
    let device: String?
}

private struct Response: Encodable, Sendable {
    var error: String? = nil
    var scope: String? = nil
    var cursor: String? = nil
    var more: Bool? = nil
    var changes: [CloudChange]? = nil
    var version: String? = nil
    var scheduled: Int? = nil
    var exported: Bool? = nil
}

private final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate, Sendable {
    static let shared = NotificationDelegate()

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        return [.banner, .sound]
    }
}

private func reminderDate(_ reminder: Reminder, calendar: Calendar) -> Date? {
    if let timestamp = reminder.timestamp {
        return Date(timeIntervalSince1970: TimeInterval(timestamp))
    }
    guard let rawDue = reminder.due, let days = reminder.days else { return nil }
    let parts = rawDue.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3,
          let due = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 9))
    else { return nil }
    return calendar.date(byAdding: .day, value: -days, to: due)
}

private func reminders(_ request: Request) async throws -> Response {
    let desired = request.reminders ?? []
    let calendar = Calendar(identifier: .gregorian)
    if request.operation == "validate_reminder" {
        guard let reminder = desired.first, let date = reminderDate(reminder, calendar: calendar), date > Date()
        else { throw ServiceError.reminderPast }
        return Response()
    }
    guard Bundle.main.bundleIdentifier != nil else { throw ServiceError.unconfigured }
    let center = UNUserNotificationCenter.current()
    if center.delegate == nil { center.delegate = NotificationDelegate.shared }
    if request.operation == "authorize_reminders" {
        guard try await center.requestAuthorization(options: [.alert, .sound]) else {
            throw ServiceError.notificationsDenied
        }
        return Response()
    }
    let pending = await center.pendingNotificationRequests().filter {
        $0.identifier.hasPrefix("synapse-reminder-") || $0.identifier.hasPrefix("nexus-reminder-")
    }
    if desired.isEmpty {
        center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier))
        return Response(scheduled: 0)
    }
    let status = await center.notificationSettings().authorizationStatus
    guard status == .authorized || status == .provisional else {
        throw ServiceError.notificationsDenied
    }
    let requests = desired.compactMap { reminder -> (Date, UNNotificationRequest)? in
        guard let date = reminderDate(reminder, calendar: calendar), date > Date()
        else { return nil }
        let content = UNMutableNotificationContent()
        content.title = reminder.title
        content.body = reminder.body.map { "\($0) · \(reminder.project)" } ?? "Échéance du projet \(reminder.project)"
        content.sound = .default
        var reminderCalendar = calendar
        if reminder.timestamp != nil, let utc = TimeZone(secondsFromGMT: 0) {
            // An assessment reminder belongs to an instant, even if the device changes time zone.
            reminderCalendar.timeZone = utc
        }
        var dateComponents = reminderCalendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        if reminder.timestamp != nil { dateComponents.timeZone = reminderCalendar.timeZone }
        let trigger = UNCalendarNotificationTrigger(dateMatching: dateComponents, repeats: false)
        return (date, UNNotificationRequest(identifier: "synapse-reminder-\(reminder.id)", content: content, trigger: trigger))
    }.sorted { ($0.0, $0.1.identifier) < ($1.0, $1.1.identifier) }.prefix(60).map { $0.1 }
    let wanted = Set(requests.map(\.identifier))
    center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter { !wanted.contains($0) })
    let previous = Dictionary(uniqueKeysWithValues: pending.map { ($0.identifier, $0) })
    for notification in requests {
        if let old = previous[notification.identifier],
           (old.trigger as? UNCalendarNotificationTrigger)?.dateComponents == (notification.trigger as? UNCalendarNotificationTrigger)?.dateComponents,
           old.content.title == notification.content.title, old.content.body == notification.content.body {
            continue
        }
        try await center.add(notification)
    }
    return Response(scheduled: requests.count)
}

private func cloud(_ request: Request) async throws -> Response {
    guard let containerID = configuredContainer(),
          let environment = cloudKitSetting("Environment"),
          environment == "Development" || environment == "Production"
    else { throw ServiceError.unconfigured }
    let container = CKContainer(identifier: containerID)
    let user = try await container.userRecordID()
    let scope = "\(containerID)/\(environment)/\(user.recordName)"
    if request.operation == "cloud_identity" { return Response(scope: scope) }
    guard request.scope == scope else { throw ServiceError.accountChanged }

    let database = container.privateCloudDatabase
    let zone = CKRecordZone(zoneName: "NexusRegistryV1").zoneID
    switch request.operation {
    case "cloud_pull":
        let token: CKServerChangeToken?
        if let encoded = request.cursor {
            guard let bytes = Data(base64Encoded: encoded),
                  let decoded = try NSKeyedUnarchiver.unarchivedObject(ofClass: CKServerChangeToken.self, from: bytes)
            else { throw ServiceError.cursorExpired }
            token = decoded
        } else {
            token = nil
        }

        func fetch() async throws -> Response {
            let result = try await database.recordZoneChanges(inZoneWith: zone, since: token,
                desiredKeys: ["body", "revision", "device"], resultsLimit: 100)
            let changes = try result.modificationResultsByID.values.map { value in
                let record = try value.get().record
                guard let body = record["body"] as? Data, let bodyJSON = String(data: body, encoding: .utf8),
                      let version = record.recordChangeTag else { throw ServiceError.invalid }
                return CloudChange(record: bodyJSON, version: version, revision: record["revision"] as? String, device: record["device"] as? String)
            }
            // Synapse represents a deletion as a versioned record so it can be replayed.
            guard result.deletions.isEmpty else { throw ServiceError.cursorExpired }
            guard try await container.userRecordID().recordName == user.recordName else { throw ServiceError.accountChanged }
            let bytes = try NSKeyedArchiver.archivedData(withRootObject: result.changeToken, requiringSecureCoding: true)
            return Response(cursor: bytes.base64EncodedString(), more: result.moreComing, changes: changes)
        }
        do { return try await fetch() }
        catch let error as CKError where error.code == .zoneNotFound && token == nil {
            _ = try await database.save(CKRecordZone(zoneID: zone))
            return try await fetch()
        }
    case "cloud_push":
        guard let name = request.recordName, let body = request.record, let revision = request.revision, let device = request.device
        else { throw ServiceError.invalid }
        let id = CKRecord.ID(recordName: name, zoneID: zone)
        var record: CKRecord
        do {
            record = try await database.record(for: id)
            if (record["revision"] as? String) == revision,
               let version = record.recordChangeTag { return Response(version: version) }
            guard record.recordChangeTag == request.baseVersion else { throw ServiceError.conflict }
        } catch let error as CKError where error.code == .unknownItem {
            guard request.baseVersion == nil else { throw ServiceError.conflict }
            record = CKRecord(recordType: "NexusRegistryRecord", recordID: id)
        }
        record["body"] = Data(body.utf8) as CKRecordValue
        record["revision"] = revision as CKRecordValue
        record["device"] = device as CKRecordValue
        guard try await container.userRecordID().recordName == user.recordName else { throw ServiceError.accountChanged }
        let result = try await database.modifyRecords(saving: [record], deleting: [],
            savePolicy: .ifServerRecordUnchanged, atomically: true)
        guard let saved = result.saveResults[id], let version = try saved.get().recordChangeTag
        else { throw ServiceError.invalid }
        return Response(version: version)
    default:
        throw ServiceError.invalid
    }
}

@_cdecl("synapse_service")
public func synapseService(_ input: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard let request = try? JSONDecoder().decode(Request.self, from: Data(String(cString: input).utf8))
    else { return strdup("{\"error\":\"invalid\"}") }
    let result = OSAllocatedUnfairLock(initialState: Response(error: "temporary"))
    let complete = DispatchSemaphore(value: 0)
    let task = Task {
        let response: Response
        do {
            if request.operation.hasPrefix("cloud_") {
                response = try await cloud(request)
            } else if request.operation == "preview_file" {
                guard let path = request.filePath, await AttachmentPreview.present(path, name: request.fileName) else {
                    throw ServiceError.unconfigured
                }
                response = Response()
            } else if request.operation == "export_file" {
                #if os(iOS)
                guard let path = request.filePath else { throw ServiceError.invalid }
                response = Response(exported: await BackupExport.present(path))
                #else
                throw ServiceError.unconfigured
                #endif
            } else {
                response = try await reminders(request)
            }
        } catch {
            switch error {
            case ServiceError.unconfigured: response = Response(error: "unconfigured")
            case ServiceError.accountChanged: response = Response(error: "account_changed")
            case ServiceError.notificationsDenied: response = Response(error: "notifications_denied")
            case ServiceError.reminderPast: response = Response(error: "reminder_past")
            case ServiceError.conflict: response = Response(error: "conflict")
            case ServiceError.cursorExpired: response = Response(error: "cursor_expired")
            case let error as CKError:
                switch error.code {
                case .serverRecordChanged: response = Response(error: "conflict")
                case .changeTokenExpired, .userDeletedZone: response = Response(error: "cursor_expired")
                case .notAuthenticated: response = Response(error: "account_changed")
                case .badContainer, .missingEntitlement: response = Response(error: "unconfigured")
                default: response = Response(error: "temporary")
                }
            default: response = Response(error: "temporary")
            }
        }
        result.withLock { $0 = response }
        complete.signal()
    }
    let seconds = request.operation == "authorize_reminders" || request.operation == "export_file" ? 180 : 15
    if complete.wait(timeout: .now() + .seconds(seconds)) == .timedOut {
        task.cancel()
        return strdup("{\"error\":\"temporary\"}")
    }
    let response = result.withLock { $0 }
    guard let data = try? JSONEncoder().encode(response) else { return nil }
    return strdup(String(decoding: data, as: UTF8.self))
}

@_cdecl("synapse_free_service_response")
public func synapseFreeServiceResponse(_ value: UnsafeMutablePointer<CChar>) {
    free(value)
}

@MainActor
private final class AttachmentPreview: NSObject {
    #if os(iOS)
    private static let shared = AttachmentPreview()
    private var item: AttachmentPreviewItem?

    static func present(_ path: String, name: String?) -> Bool {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }),
              var presenter = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
        else { return false }
        while let next = presenter.presentedViewController { presenter = next }
        guard !(presenter is QLPreviewController) else { return false }
        let item = AttachmentPreviewItem(path, name: name)
        guard QLPreviewController.canPreview(item) else { return false }
        shared.item = item
        let controller = QLPreviewController()
        controller.dataSource = shared
        presenter.present(controller, animated: true)
        return true
    }
    #else
    private static var window: NSWindow?

    static func present(_ path: String, name: String?) -> Bool {
        let bounds = NSRect(x: 0, y: 0, width: 780, height: 620)
        guard let view = QLPreviewView(frame: bounds, style: .normal) else { return false }
        view.previewItem = AttachmentPreviewItem(path, name: name)
        let previewWindow = NSWindow(contentRect: bounds, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        previewWindow.title = name ?? "Aperçu du document"
        previewWindow.isReleasedWhenClosed = false
        previewWindow.contentView = view
        window?.close()
        window = previewWindow
        previewWindow.center()
        previewWindow.makeKeyAndOrderFront(nil)
        return true
    }
    #endif
}

private final class AttachmentPreviewItem: NSObject, QLPreviewItem {
    let previewItemURL: URL?
    let previewItemTitle: String?

    init(_ path: String, name: String?) {
        previewItemURL = URL(fileURLWithPath: path)
        previewItemTitle = name
    }
}

#if os(iOS)
extension AttachmentPreview: QLPreviewControllerDataSource {
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { item == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        item ?? AttachmentPreviewItem("/", name: nil)
    }
}
#endif

#if os(iOS)
@MainActor
private final class BackupExport: NSObject, UIDocumentPickerDelegate {
    private static var current: BackupExport?
    private let continuation: CheckedContinuation<Bool, Never>

    init(_ continuation: CheckedContinuation<Bool, Never>) { self.continuation = continuation }

    static func present(_ path: String) async -> Bool {
        guard current == nil,
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }),
              var presenter = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
        else { return false }
        while let next = presenter.presentedViewController { presenter = next }
        return await withCheckedContinuation { continuation in
            let delegate = BackupExport(continuation)
            current = delegate
            let picker = UIDocumentPickerViewController(forExporting: [URL(fileURLWithPath: path)], asCopy: true)
            picker.delegate = delegate
            presenter.present(picker, animated: true)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(!urls.isEmpty)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(false)
    }

    private func finish(_ exported: Bool) {
        guard Self.current === self else { return }
        Self.current = nil
        continuation.resume(returning: exported)
    }
}
#endif
