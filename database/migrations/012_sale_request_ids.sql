-- One sale per till request. When the answer to a sale is lost (slow or broken
-- network), the till sends the sale again with the same id: the unique key
-- keeps it from being saved twice. request_hash tells whether the cart was
-- changed in between.
ALTER TABLE sales
  ADD COLUMN request_id CHAR(32) NULL COMMENT 'Made by the till for each cart' AFTER original_sold_at,
  ADD COLUMN request_hash CHAR(64) NULL COMMENT 'SHA-256 of what the till sent' AFTER request_id,
  ADD UNIQUE KEY uq_sales_request (request_id);
