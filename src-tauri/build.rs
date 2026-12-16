fn main() {
    #[cfg(target_os = "macos")]
    link_cloudkit_bridge();

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "list_projects",
            "get_project",
            "create_project",
            "update_project",
            "open_project_repository",
            "get_preferences",
            "update_preferences",
            "get_grade_sort",
            "set_grade_sort",
            "get_planning_view",
            "set_planning_view",
            "list_documents",
            "get_document",
            "create_note",
            "update_document",
            "import_attachment",
            "open_attachment",
            "import_model_bundle",
            "attachment_size",
            "read_attachment",
            "preview_attachment",
            "get_planning",
            "save_task",
            "save_milestone",
            "set_task_milestone",
            "set_task_status",
            "set_milestone_status",
            "get_icloud_status",
            "list_courses",
            "get_course",
            "save_course",
            "remove_course",
            "save_grade",
            "remove_grade",
            "list_grade_scenarios",
            "save_grade_scenario",
            "remove_grade_scenario",
            "workspace_deadlines",
            "search_workspace",
            "list_sessions",
            "save_session",
            "assign_session",
            "set_reminder",
            "cloud_status",
            "cloud_enable",
            "cloud_sync",
            "cloud_resolve",
            "export_backup",
            "inspect_backup",
            "discard_backup",
            "restore_backup",
            "list_inbox",
            "quick_capture",
            "file_capture",
            "list_trash",
            "set_item_trash",
            "list_dependencies",
            "set_dependency",
            "list_course_letters",
            "save_course_letters",
            "list_item_history",
            "restore_item_version",
            "list_course_meetings",
            "save_course_meeting",
            "remove_course_meeting",
            "change_course_meeting_exception",
            "get_calendar_course_selection",
            "change_calendar_course_selection",
            "list_calendar",
            "get_session_report",
            "export_workspace_report",
        ]),
    ))
    .expect("error while generating Synapse capabilities");
}

#[cfg(target_os = "macos")]
fn link_cloudkit_bridge() {
    use std::{env, path::PathBuf, process::Command};

    const MACOS_MIN: &str = "14.5";
    const IOS_MIN: &str = "17.5";
    const SOURCES: &[&str] = &["swift/AccountStatus.swift", "swift/Services.swift"];

    let target = env::var("TARGET").expect("Cargo provides the target");
    let (arch, platform) = match target.split_once("-apple-") {
        Some(("aarch64", platform)) => ("arm64", platform),
        Some(("x86_64", platform)) => ("x86_64", platform),
        _ => return,
    };
    let (sdk, swift_platform) = match (arch, platform) {
        (_, "darwin") => ("macosx", format!("macosx{MACOS_MIN}")),
        ("arm64", "ios") => ("iphoneos", format!("ios{IOS_MIN}")),
        (_, "ios-sim") | ("x86_64", "ios") => {
            ("iphonesimulator", format!("ios{IOS_MIN}-simulator"))
        }
        _ => return,
    };

    for source in SOURCES {
        println!("cargo:rerun-if-changed={source}");
    }
    let sdk_path = Command::new("xcrun")
        .args(["--sdk", sdk, "--show-sdk-path"])
        .output()
        .expect("Xcode must provide xcrun");
    assert!(
        sdk_path.status.success(),
        "Xcode could not resolve the {sdk} SDK"
    );
    let sdk_path = std::str::from_utf8(&sdk_path.stdout).expect("Xcode SDK path must be UTF-8");
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo provides an output directory"));

    // A direct Swift compile avoids using the iOS sysroot to build a host-only
    // SwiftPM manifest when Cargo is invoked by an Xcode simulator build.
    let result = Command::new("xcrun")
        .args(["--sdk", sdk, "swiftc", "-sdk", sdk_path.trim(), "-target"])
        .arg(format!("{arch}-apple-{swift_platform}"))
        .arg("-module-cache-path")
        .arg(output.join("swift-module-cache"))
        .args([
            "-parse-as-library",
            "-emit-library",
            "-static",
            "-module-name",
            "SynapseCloudKit",
        ])
        .args(["-O", "-o"])
        .arg(output.join("libSynapseCloudKit.a"))
        .args(SOURCES)
        .status()
        .expect("Xcode must provide the Swift compiler");
    assert!(
        result.success(),
        "Swift could not compile the Synapse CloudKit bridge"
    );

    swift_rs::SwiftLinker::new(MACOS_MIN)
        .with_ios(IOS_MIN)
        .link();
    println!("cargo:rustc-link-search=native={}", output.display());
    println!("cargo:rustc-link-lib=static=SynapseCloudKit");
    println!("cargo:rustc-link-lib=framework=CloudKit");
    println!("cargo:rustc-link-lib=framework=UserNotifications");
    println!("cargo:rustc-link-lib=framework=QuickLook");
    if platform == "darwin" {
        println!("cargo:rustc-link-lib=framework=Quartz");
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
}
