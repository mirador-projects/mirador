pub use crate::http::search::PROGRESS_EVERY_FILES;
pub use crate::http::search::query::{SearchQueryError, SearchScope, parse_query, parse_scope};
pub use crate::http::search::scan::{
    HitKind, LineHit, ScanHit, StreamHit, StreamSink, StreamSummary, stream_content, stream_names,
};
