-- Commission payouts find their expense category by the code
-- 'staff_commissions'. Editing the category used to change that code, and
-- payouts could no longer be paid. Put it back: on the category the latest
-- payout was recorded under, else on the one still named "Staff commissions".
-- If the category was deleted meanwhile, add it again (a new installation
-- has no categories yet: the seed adds them).
UPDATE expense_categories SET slug = 'staff_commissions'
WHERE id = (
  SELECT id FROM (
    SELECT COALESCE(
      (SELECT e.category_id FROM salary_records r JOIN expenses e ON e.id = r.expense_id ORDER BY r.paid_at DESC, r.id DESC LIMIT 1),
      (SELECT c.id FROM expense_categories c WHERE c.name = 'Staff commissions' OR c.slug = 'staff-commissions' ORDER BY c.name = 'Staff commissions' DESC LIMIT 1)
    ) AS id
    WHERE NOT EXISTS (SELECT 1 FROM expense_categories k WHERE k.slug = 'staff_commissions')
  ) AS payout_category
);

INSERT IGNORE INTO expense_categories (name, slug)
SELECT 'Staff commissions', 'staff_commissions' FROM DUAL
WHERE EXISTS (SELECT 1 FROM expense_categories);
