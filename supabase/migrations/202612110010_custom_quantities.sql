-- Existing weighted groceries accept custom quantities to the nearest gram.
-- Piece/pack products and variants with other explicit rules retain their settings.
update public.fc_product_variants set min_quantity=1,quantity_step=1
where pricing_mode='actual_weight' and min_quantity=250 and quantity_step=250;
