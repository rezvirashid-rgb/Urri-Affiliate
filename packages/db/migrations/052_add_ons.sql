-- An add-on a customer put on a running subscription. Its price is kept here, so later changes to the product do not change it.
ALTER TABLE core.orders ADD added_line jsonb;
