use crate::domain::plugins::format::PrettierSpec;

pub(crate) const SPECS: &[PrettierSpec] = &[PrettierSpec {
    extensions: &["java"],
    file_names: &[],
    parser: "java",
}];
