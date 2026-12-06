use tauri::http::{Request, Response, StatusCode, header};
use uuid::Uuid;

use crate::{
    domain::documents::media_type,
    storage::{Store, attachments},
};

pub fn media(store: &Store, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let reply = |status| Response::builder().status(status).body(Vec::new()).unwrap();
    let head = request.method() == "HEAD";
    if !head && request.method() != "GET" {
        return reply(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some((project, id)) = request
        .uri()
        .path()
        .strip_prefix('/')
        .and_then(|path| path.split_once('/'))
        .and_then(|(project, id)| {
            Some((Uuid::parse_str(project).ok()?, Uuid::parse_str(id).ok()?))
        })
    else {
        return reply(StatusCode::NOT_FOUND);
    };
    let Ok((file, total, path)) = attachments::file_for_preview(store, project, id) else {
        return reply(StatusCode::NOT_FOUND);
    };
    let Some(mime) = path
        .extension()
        .and_then(|extension| extension.to_str())
        .and_then(media_type)
    else {
        return reply(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    };
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    let (offset, length) = if let Some(value) = request.headers().get(header::RANGE) {
        let Some((start, end)) = value
            .to_str()
            .ok()
            .and_then(|range| byte_range(range, total))
        else {
            return response
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .body(Vec::new())
                .unwrap();
        };
        response = response.status(StatusCode::PARTIAL_CONTENT).header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        );
        (start, end - start + 1)
    } else {
        (0, total)
    };
    let bytes = if head {
        Vec::new()
    } else {
        let Ok(bytes) = attachments::read_region(file, offset, length) else {
            return reply(StatusCode::NOT_FOUND);
        };
        bytes
    };
    response
        .header(header::CONTENT_LENGTH, length)
        .body(bytes)
        .unwrap()
}

fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let count = end.parse::<u64>().ok()?;
        return (count > 0).then_some((size.saturating_sub(count), last));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() {
        (start.saturating_add(attachments::PREVIEW_CHUNK_BYTES - 1)).min(last)
    } else {
        end.parse::<u64>().ok()?.min(last)
    };
    (start <= end).then_some((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_webkit_probes_and_seek_ranges() {
        assert_eq!(byte_range("bytes=0-1", 10), Some((0, 1)));
        assert_eq!(byte_range("bytes=4-", 10), Some((4, 9)));
        assert_eq!(byte_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(byte_range("bytes=5-80", 10), Some((5, 9)));
        assert_eq!(byte_range("bytes=10-", 10), None);
        assert_eq!(byte_range("bytes=0-1,3-5", 10), None);
        assert_eq!(byte_range("bytes=0-1", 0), None);
    }

    #[test]
    fn serves_a_partial_copy_only_from_the_owning_project() {
        let root = std::env::temp_dir().join(format!("synapse-media-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let source = root.join("exemple.mp4");
        std::fs::write(&source, b"0123456789").unwrap();
        let store = Store::new(root.join("synapse.sqlite3"));
        let project = store
            .access(|connection| {
                crate::storage::create_project(
                    connection,
                    crate::domain::ProjectInput {
                        name: "Aperçus".into(),
                        description: String::new(),
                        repository_url: None,
                        accent: None,
                    },
                )
            })
            .unwrap();
        let project_id = Uuid::parse_str(&project.id).unwrap();
        let document = attachments::import(&store, project_id, &source).unwrap();
        let request = |project| {
            Request::builder()
                .uri(format!("/{project}/{}", document.summary.id))
                .header(header::RANGE, "bytes=3-5")
                .body(Vec::new())
                .unwrap()
        };

        let response = media(&store, request(project_id));
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 3-5/10");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "video/mp4");
        assert_eq!(response.body(), b"345");
        assert_eq!(
            media(&store, request(Uuid::new_v4())).status(),
            StatusCode::NOT_FOUND
        );

        std::fs::remove_dir_all(root).unwrap();
    }
}
