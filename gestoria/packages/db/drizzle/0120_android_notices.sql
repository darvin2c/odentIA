ALTER TABLE push_device ADD COLUMN fcm_token text;
--> statement-breakpoint
ALTER TABLE push_device DROP CONSTRAINT push_device_keys_check, DROP CONSTRAINT push_device_app_check;
--> statement-breakpoint
ALTER TABLE push_device ADD CONSTRAINT push_device_app_check CHECK (app in ('store','courier','reparto_android')),
ADD CONSTRAINT push_device_keys_check CHECK (
  (app = 'reparto_android' AND fcm_token IS NOT NULL AND char_length(fcm_token) BETWEEN 16 AND 4096
    AND endpoint LIKE 'fcm:%' AND auth = '' AND p256dh = '')
  OR (app <> 'reparto_android' AND fcm_token IS NULL AND char_length(endpoint) BETWEEN 10 AND 1000
    AND char_length(p256dh) BETWEEN 1 AND 200 AND char_length(auth) BETWEEN 1 AND 100));
