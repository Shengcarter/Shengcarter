-- One save per form. When the answer to a payment, purchase, expense, stock or
-- points form is lost (slow or broken network), the form is sent again with
-- the same id: the primary key keeps it from being saved twice, and the first
-- result is returned. request_hash tells whether the form was changed in
-- between. (Sales have their own id, see 012.)
CREATE TABLE IF NOT EXISTS saved_requests (
  request_id   CHAR(32) NOT NULL COMMENT 'Made by the browser for each opened form',
  request_hash CHAR(64) NOT NULL COMMENT 'SHA-256 of the branch, address and content sent',
  result       JSON     NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (request_id),
  KEY idx_saved_requests_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
