use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LaunchTarget {
    Place {
        place_id: i64,
        launch_data: Option<String>,
    },

    Server {
        place_id: i64,
        job_id: String,
    },

    PrivateLink {
        place_id: i64,
        link_code: String,
    },

    PrivateAccess {
        place_id: i64,
        access_code: String,
    },

    ShareLink {
        code: String,
        link_type: String,
    },

    ShareLinkV2 {
        code: String,
    },

    Universe {
        universe_id: i64,
    },

    FollowUser {
        user_id: i64,
    },
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ParsedInput {
    Target { target: LaunchTarget },

    JobIdOnly { job_id: String },

    Username { name: String },
    Invalid { reason: String },
    Unsupported { reason: String },
}

#[derive(Default, Debug, Serialize, PartialEq, Eq)]
pub struct LogsCleaned {
    pub files: usize,
    pub bytes: u64,
}
