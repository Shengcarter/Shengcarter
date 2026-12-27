-- Products used on a service are deducted from its price at their selling
-- price (their purchase price when no selling price is set), so the salon's
-- markup on them is not shared out as commission. Cost of goods and stock
-- value keep the purchase price: purchase_cost records what the products used
-- cost the salon. Everything saved before this change was costed at purchase
-- price, so its purchase cost is the cost already saved.

ALTER TABLE sale_item_products
  ADD COLUMN purchase_unit_cost DECIMAL(14,4) NOT NULL DEFAULT 0 COMMENT 'What one usage unit cost the salon (purchase price)' AFTER unit_cost,
  ADD COLUMN purchase_cost DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'What these products cost the salon (purchase price): counted in cost of goods' AFTER total_cost;
UPDATE sale_item_products SET purchase_unit_cost = unit_cost, purchase_cost = total_cost;

ALTER TABLE sale_item_finance
  ADD COLUMN purchase_cost DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'What the products used cost the salon (purchase price): counted in cost of goods' AFTER consumption_cost;
UPDATE sale_item_finance SET purchase_cost = consumption_cost;
