CREATE TABLE alerts (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL
);

CREATE INDEX idx_alerts_user_id ON alerts(user_id);

CREATE TABLE alert_lead_days (
    alert_id TEXT NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    lead_days INTEGER NOT NULL CHECK (lead_days >= 0),
    fired_at TIMESTAMP,
    dismissed_at TIMESTAMP,
    snoozed_until TIMESTAMP,
    PRIMARY KEY (alert_id, lead_days)
);

CREATE TABLE alert_deliveries (
    alert_id TEXT NOT NULL,
    lead_days INTEGER NOT NULL,
    channel TEXT NOT NULL,
    sent_at TIMESTAMP NOT NULL,
    PRIMARY KEY (alert_id, lead_days, channel),
    FOREIGN KEY (alert_id, lead_days)
        REFERENCES alert_lead_days(alert_id, lead_days) ON DELETE CASCADE
);
