//! MD-01..MD-04: Markdown rendering, URL/link safety, raw HTML and document routes.

#[path = "render/common.rs"]
mod common;
#[path = "render/md_01_commonmark_code_lists_quotes.rs"]
mod md_01_commonmark_code_lists_quotes;
#[path = "render/md_02_extensions.rs"]
mod md_02_extensions;
#[path = "render/md_03_links_images_autolinks.rs"]
mod md_03_links_images_autolinks;
#[path = "render/md_04_raw_html_headings_frontmatter.rs"]
mod md_04_raw_html_headings_frontmatter;
