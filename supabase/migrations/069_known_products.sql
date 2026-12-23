-- What the assistant may say about a product: only products shown to customers, with the price and stock of this moment.
create or replace function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$
 select p.id,p.name,p.name||': '||crm_fake.rupees(coalesce(p.sale,p.price))||case when p.sale is not null then ' (was '||crm_fake.rupees(p.price)||')' else '' end
  ||'. '||case when p.stock=0 then 'Out of stock right now.' else 'Available.' end||case when btrim(p.description)<>'' then ' '||btrim(p.description) else '' end
 from public.products p where p.tenant_id=w and p.shown
$$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
