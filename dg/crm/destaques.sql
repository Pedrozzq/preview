-- =====================================================================
--  DG COSMETICS · DESTAQUE DO SITE (seção 1 da página inicial)
--  Rode DEPOIS do schema.sql (Supabase > SQL Editor > Run). Pode rodar de novo: não apaga nada.
--
--  Quais perfumes giram no topo do site, em que ordem e com qual texto de promoção.
--  O CRM (aba "Destaque do site") grava aqui; o site (js/crm-loja.js) lê ao vivo.
--  Tabela vazia = o site usa a lista padrão do index.html (HERO_FRASCOS).
-- =====================================================================
create table if not exists public.site_destaques (
  posicao       int primary key check (posicao between 1 and 12),
  produto_id    text not null,                       -- id do produto no site (PRODUTOS do index.html), sem o tamanho
  promo         text check (promo is null or length(promo) <= 200),
  atualizado_em timestamptz not null default now()
);
alter table public.site_destaques enable row level security;

-- vitrine: qualquer visitante lê (é o que aparece no site)
drop policy if exists "vitrine destaques" on public.site_destaques;
create policy "vitrine destaques" on public.site_destaques for select to anon, authenticated using (true);
-- só a equipe logada altera
drop policy if exists "equipe destaques" on public.site_destaques;
create policy "equipe destaques" on public.site_destaques for all to authenticated using (true) with check (true);
grant select on public.site_destaques to anon;
grant select, insert, update, delete on public.site_destaques to authenticated;

-- Salva a lista inteira de uma vez (na ordem recebida): [{produto_id, promo}, ...]
create or replace function public.destaques_salvar(p_itens jsonb)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if jsonb_typeof(coalesce(p_itens, '[]'::jsonb)) <> 'array' then raise exception 'Lista inválida'; end if;
  if jsonb_array_length(coalesce(p_itens, '[]'::jsonb)) > 12 then raise exception 'No máximo 12 perfumes no destaque'; end if;
  delete from public.site_destaques where true;
  insert into public.site_destaques (posicao, produto_id, promo)
  select row_number() over (order by t.ord)::int,
         trim(t.x->>'produto_id'),
         nullif(left(trim(coalesce(t.x->>'promo', '')), 200), '')
    from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) with ordinality as t(x, ord)
   where nullif(trim(t.x->>'produto_id'), '') is not null;
end $$;
revoke all on function public.destaques_salvar(jsonb) from public, anon;
grant execute on function public.destaques_salvar(jsonb) to authenticated;

notify pgrst, 'reload schema';
