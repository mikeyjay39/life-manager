use axum::{
    Router,
    extract::FromRef,
    routing::{get, post},
};

use crate::{
    AuthState,
    infrastructure::{
        login_handler::login,
        password_reset_handler::{password_reset_confirm, password_reset_request},
        signup_handler::signup,
        terms_accept_handler::accept_terms,
        terms_handler::get_terms,
        test_protected_endpoint_handler::test_protected_endpoint,
        verify_email_handler::verify_email,
    },
};

pub fn auth_router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    AuthState: FromRef<S>,
{
    Router::new()
        .route("/login", post(login))
        .route("/signup", post(signup))
        .route("/terms", get(get_terms))
        .route("/terms/accept", post(accept_terms))
        .route("/verify-email", post(verify_email))
        .route("/password-reset/request", post(password_reset_request))
        .route("/password-reset/confirm", post(password_reset_confirm))
        .route("/protected", get(test_protected_endpoint))
}
