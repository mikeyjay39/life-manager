use std::error::Error;
use std::sync::Arc;

use auth::{AuthState, AuthStateBuilder, Tenant};
use chrono::Utc;
use deadpool_diesel::sqlite::Pool;

use crate::domain::document::document_extractor::DocumentExtractor;
use crate::lifemancloud_terms;
use crate::{
    application::{
        alert::alert_use_cases::AlertUseCases, alert::due_alert_scanner::FiredCount,
        alert::run_alert_scan_command::RunAlertScan,
        alert::send_reminder_emails_command::SendReminderEmails,
        car::car_maintenance_event_use_cases::CarMaintenanceEventUseCases,
        car::car_use_cases::CarUseCases, document::document_use_cases::DocumentUseCases,
        health::doctor_visit_use_cases::DoctorVisitUseCases,
        health::health_member_use_cases::HealthMemberUseCases,
        health::health_reading_use_cases::HealthReadingUseCases,
    },
    infrastructure::{
        alert::document_alert_orm_collection::DocumentAlertOrmCollection,
        alert::due_alert_orm_scanner::DueAlertOrmScanner,
        alert::reminder_email_orm_outbox::{ReminderEmailOrmOutbox, SEND_TIMEOUT},
        car::car_documents_orm_collection::CarDocumentsOrmCollection,
        car::car_maintenance_event_documents_orm_collection::CarMaintenanceEventDocumentsOrmCollection,
        car::car_maintenance_event_orm_collection::CarMaintenanceEventOrmCollection,
        car::car_orm_collection::CarOrmCollection,
        document::document_extraction_orm_collection::DocumentExtractionOrmCollection,
        document::document_orm_collection::DocumentOrmCollection,
        document::document_orm_write_model::DocumentOrmWriteModel,
        health::doctor_visit_orm_collection::DoctorVisitOrmCollection,
        health::health_member_orm_collection::HealthMemberOrmCollection,
        health::health_reading_orm_collection::HealthReadingOrmCollection,
        shared::cloudflare_document_extractor_adapter::{
            CloudflareConfig, CloudflareDocumentExtractorAdapter,
        },
        shared::db::{create_connection_pool, create_connection_pool_from_url, run_migrations},
        shared::pdf_reader_adapter::LopdfPdfReader,
        shared::reqwest_http_client::ReqwestHttpClient,
    },
};

#[derive(Clone)]
pub struct LifemancloudState {
    pub(crate) document_use_cases: Arc<DocumentUseCases>,
    pub(crate) health_member_use_cases: Arc<HealthMemberUseCases>,
    pub(crate) health_reading_use_cases: Arc<HealthReadingUseCases>,
    pub(crate) doctor_visit_use_cases: Arc<DoctorVisitUseCases>,
    pub(crate) car_use_cases: Arc<CarUseCases>,
    pub(crate) car_maintenance_event_use_cases: Arc<CarMaintenanceEventUseCases>,
    pub(crate) alert_use_cases: Arc<AlertUseCases>,
    pub(crate) alert_scan: Arc<RunAlertScan>,
    pub(crate) auth_state: AuthState,
}

impl LifemancloudState {
    /// Runs one scan for due alerts, as the hourly job does.
    pub async fn run_alert_scan(&self) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
        self.alert_scan.execute(Utc::now().naive_utc()).await
    }
}

#[derive(Clone, Default)]
pub struct LifemancloudDeps {
    pub database_url: Option<String>,
    pub db_pool: Option<Arc<Pool>>,
    pub document_use_cases: Option<Arc<DocumentUseCases>>,
    pub health_member_use_cases: Option<Arc<HealthMemberUseCases>>,
    pub health_reading_use_cases: Option<Arc<HealthReadingUseCases>>,
    pub doctor_visit_use_cases: Option<Arc<DoctorVisitUseCases>>,
    pub car_use_cases: Option<Arc<CarUseCases>>,
    pub car_maintenance_event_use_cases: Option<Arc<CarMaintenanceEventUseCases>>,
    pub alert_use_cases: Option<Arc<AlertUseCases>>,
    pub auth_state: Option<AuthState>,
}

impl LifemancloudDeps {
    pub fn from_env() -> Self {
        Self::default()
    }
}

pub struct LifemancloudStateBuilder;

impl LifemancloudStateBuilder {
    pub fn new() -> Self {
        Self
    }

    pub async fn build(self, deps: LifemancloudDeps) -> anyhow::Result<LifemancloudState> {
        tracing::info!("Building LifemancloudState...");
        let pool = match deps.db_pool {
            Some(pool) => pool,
            None => {
                let pool = match deps.database_url {
                    Some(url) => create_connection_pool_from_url(&url)?,
                    None => create_connection_pool()?,
                };
                Arc::new(init_db(pool).await?)
            }
        };
        tracing::info!("LifemancloudState DB pool initialized.");
        let auth_state = match deps.auth_state {
            Some(auth_state) => auth_state,
            None => {
                AuthStateBuilder::new()
                    .with_terms(lifemancloud_terms()?)
                    .build(Tenant::new("lifemancloud"), pool.clone())
                    .await?
            }
        };
        let document_use_cases = match deps.document_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(default_document_use_cases(pool.clone())),
        };
        let health_member_use_cases = match deps.health_member_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(HealthMemberUseCases {
                health_member_repository: Arc::new(HealthMemberOrmCollection::new(pool.clone())),
            }),
        };
        let health_reading_use_cases = match deps.health_reading_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(HealthReadingUseCases {
                health_reading_repository: Arc::new(HealthReadingOrmCollection::new(pool.clone())),
                health_member_repository: health_member_use_cases.health_member_repository.clone(),
            }),
        };
        let doctor_visit_use_cases = match deps.doctor_visit_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(DoctorVisitUseCases {
                doctor_visit_repository: Arc::new(DoctorVisitOrmCollection::new(pool.clone())),
                health_member_repository: health_member_use_cases.health_member_repository.clone(),
            }),
        };
        let alert_use_cases = match deps.alert_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(AlertUseCases {
                document_repository: document_use_cases.document_repository.clone(),
                document_alert_repository: Arc::new(DocumentAlertOrmCollection::new(pool.clone())),
                fired_alert_reader: Arc::new(DocumentAlertOrmCollection::new(pool.clone())),
            }),
        };
        let alert_scan = Arc::new(RunAlertScan {
            scanner: Arc::new(DueAlertOrmScanner::new(pool.clone())),
            reminder_emails: SendReminderEmails {
                outbox: Arc::new(ReminderEmailOrmOutbox::new(
                    pool.clone(),
                    auth_state.email_sender(),
                    SEND_TIMEOUT,
                )),
                account_emails: auth_state.account_email_reader(),
            },
        });
        let car_use_cases = match deps.car_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(CarUseCases {
                car_repository: Arc::new(CarOrmCollection::new(pool.clone())),
                document_repository: document_use_cases.document_repository.clone(),
                car_documents_writer: Arc::new(CarDocumentsOrmCollection::new(pool.clone())),
            }),
        };
        let car_maintenance_event_use_cases = match deps.car_maintenance_event_use_cases {
            Some(use_cases) => use_cases,
            None => Arc::new(CarMaintenanceEventUseCases {
                car_maintenance_event_repository: Arc::new(CarMaintenanceEventOrmCollection::new(
                    pool.clone(),
                )),
                car_repository: car_use_cases.car_repository.clone(),
                document_repository: document_use_cases.document_repository.clone(),
                car_maintenance_event_documents_writer: Arc::new(
                    CarMaintenanceEventDocumentsOrmCollection::new(pool),
                ),
            }),
        };
        Ok(LifemancloudState {
            document_use_cases,
            health_member_use_cases,
            health_reading_use_cases,
            doctor_visit_use_cases,
            car_use_cases,
            car_maintenance_event_use_cases,
            alert_use_cases,
            alert_scan,
            auth_state,
        })
    }
}

impl Default for LifemancloudStateBuilder {
    fn default() -> Self {
        Self::new()
    }
}

fn default_document_use_cases(pool: Arc<Pool>) -> DocumentUseCases {
    tracing::info!("Creating default DocumentUseCases...");
    let extraction = Arc::new(DocumentExtractionOrmCollection::new(pool.clone()));
    DocumentUseCases {
        document_repository: Arc::new(DocumentOrmCollection::new(pool.clone())),
        document_write_model: Arc::new(DocumentOrmWriteModel::new(pool)),
        extraction_limits_reader: extraction.clone(),
        extraction_usage: extraction,
        document_extractor: default_document_extractor(),
        pdf_reader: Arc::new(LopdfPdfReader),
    }
}

/// Logs whether extraction is on and the model id. Never logs the API token.
fn default_document_extractor() -> Option<Arc<dyn DocumentExtractor>> {
    let Some(config) = CloudflareConfig::from_env() else {
        tracing::warn!(
            "Document extraction is disabled: CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is not set"
        );
        return None;
    };
    tracing::info!("Document extraction is enabled with model {}", config.model);
    Some(Arc::new(CloudflareDocumentExtractorAdapter::new(
        config,
        Arc::new(ReqwestHttpClient::new()),
    )))
}

async fn init_db(pool: Pool) -> anyhow::Result<Pool> {
    tracing::info!("Running lifemancloud migrations...");
    run_migrations(&pool).await?;
    Ok(pool)
}
