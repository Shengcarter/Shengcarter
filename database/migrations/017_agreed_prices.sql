-- A service's price can be changed for one booking. price_edited marks a price
-- agreed with the customer: it stays when the appointment is moved, and the
-- till charges it. Other booked services keep following the service's price.
ALTER TABLE appointment_services
  ADD COLUMN price_edited TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = price agreed for this booking' AFTER price;
