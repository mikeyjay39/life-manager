use axum::{
    Router,
    routing::{get, post, put},
};

use crate::infrastructure::{
    alert::alert_handler::{
        add_alert_lead_day, disable_document_alerts, dismiss_alert, enable_document_alerts,
        get_document_alerts, list_fired_alerts, remove_alert_lead_day, snooze_alert,
    },
    shared::app_state::LifemancloudState,
};

/// Alert routes of one Document. Mount them with the Document routes.
pub fn document_alert_router() -> Router<LifemancloudState> {
    Router::new()
        .route(
            "/{id}/alerts",
            get(get_document_alerts)
                .put(enable_document_alerts)
                .delete(disable_document_alerts),
        )
        .route(
            "/{id}/alerts/lead-days/{lead_days}",
            put(add_alert_lead_day).delete(remove_alert_lead_day),
        )
}

/// Routes for the fired Alerts of the user.
pub fn alert_router() -> Router<LifemancloudState> {
    Router::new()
        .route("/", get(list_fired_alerts))
        .route(
            "/{alert_id}/lead-days/{lead_days}/dismiss",
            post(dismiss_alert),
        )
        .route(
            "/{alert_id}/lead-days/{lead_days}/snooze",
            post(snooze_alert),
        )
}
