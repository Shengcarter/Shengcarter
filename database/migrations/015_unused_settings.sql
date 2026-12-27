-- Settings that never had an effect. "OpenAI" could be chosen for AI insights
-- but was never built: back to the built-in insights. Staff always share a
-- service equally, so the setting for it is gone.
UPDATE settings SET setting_value = JSON_QUOTE('rule_based')
WHERE setting_key = 'integrations.ai_provider' AND setting_value = CAST('"openai"' AS JSON);

DELETE FROM settings WHERE setting_key = 'financial.staff_split_rule';
