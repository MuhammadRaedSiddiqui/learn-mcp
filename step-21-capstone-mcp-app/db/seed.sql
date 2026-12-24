-- Sample data only. Replace just the first value of each profile with a distinct D1 organization ID.
BEGIN;
DO $seed$
DECLARE
  profile record;
  company text;
BEGIN
  -- Each organization travels with its data, regardless of the actual ID or row order.
  FOR profile IN
    SELECT * FROM (VALUES
      ('company-1','USD',10,'Kraft box',125,3,6,12,'label','Address labels',2,
       'Harbor Supply','orders@harbor.example','Net 30','Use dock A',
       '10000000-0000-4000-8000-000000000001'::uuid,'Morning delivery'),
      ('company-2','GBP',4,'White box',85,25,8,18,'pallet','Wooden pallet',5,
       'Moor Packaging','orders@moor.example','Net 14','Use gate B',
       '20000000-0000-4000-8000-000000000002'::uuid,'Afternoon delivery')
    ) AS samples(org_id,currency,default_threshold,box_name,box_cost,box_stock,
                 tape_threshold,tape_stock,extra_id,extra_name,extra_threshold,
                 supplier_name,contact,terms,supplier_notes,order_id,order_notes)
  LOOP
    company := profile.org_id;
    PERFORM set_config('app.tenant_id', company, true);
    INSERT INTO inventory.company_settings VALUES
      (company,profile.currency,profile.default_threshold);
    INSERT INTO inventory.products VALUES
      (company,'box','BOX-01',profile.box_name,'each',NULL),
      (company,'tape','TAPE-01','Packing tape','roll',profile.tape_threshold),
      (company,profile.extra_id,'SUP-01',profile.extra_name,'pack',profile.extra_threshold);
    INSERT INTO inventory.suppliers VALUES
      (company,'pack',profile.supplier_name,profile.contact,profile.terms,profile.supplier_notes);
    INSERT INTO inventory.supplier_products SELECT company,'pack',product_id,
      CASE WHEN product_id='box' THEN profile.box_cost ELSE 250 END
      FROM inventory.products WHERE org_id=company;
    INSERT INTO inventory.stock_movements(org_id,product_id,delta,reason,actor,retry_key) VALUES
      (company,'box',profile.box_stock,'Opening count','seed','open-box'),
      (company,'tape',profile.tape_stock,'Opening count','seed','open-tape');
    INSERT INTO inventory.purchase_orders(org_id,order_id,supplier_id,created_by,notes,submission_key,request_hash)
      VALUES (company,profile.order_id,'pack','seed',profile.order_notes,'example','seed');
    INSERT INTO inventory.purchase_order_lines VALUES (company,profile.order_id,'tape',4,250);
  END LOOP;
END $seed$;
COMMIT;
