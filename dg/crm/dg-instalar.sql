-- =====================================================================
--  DG COSMETICS · CRM — INSTALAÇÃO COMPLETA (um arquivo só)
--  Supabase (projeto da DG) > SQL Editor > New query > cole TUDO > Run
--  Se aparecer o aviso de "destructive operation", confirme em "Run this query".
--  Pode rodar de novo sem perder dados (cada parte usa "if not exists" / "or replace").
--  Junta, nesta ordem: schema.sql, site-pedidos.sql, perfumaria.sql, checkout-aguardando.sql, oferta-tolerancia.sql, atendimento.sql, agendamento.sql, margem.sql, custo-historico.sql, mensagens-prontas.sql, compras.sql, loja-manual.sql, whatsapp.sql, notificacoes.sql, tarefas.sql, destaques.sql, notificacoes-permissoes.sql
-- =====================================================================


-- #####################################################################
-- ### schema.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Schema completo para Supabase (Postgres)
--  Como usar: Supabase > SQL Editor > New query > cole tudo > Run
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABELAS
-- ---------------------------------------------------------------------

create table if not exists public.clientes (
  id                 uuid primary key default gen_random_uuid(),
  nome               text not null,
  telefone           text not null unique,          -- só dígitos, ex: 5531999998888
  email              text,
  data_nascimento    date,
  maior_idade        boolean not null default false, -- confirmado pelo agente/atendente
  endereco           text,
  bairro             text,
  cidade             text default 'Ouro Preto',
  ponto_referencia   text,
  observacoes        text,
  tags               text[] not null default '{}',
  origem             text not null default 'whatsapp' check (origem in ('whatsapp','manual','loja','instagram')),
  bloqueado          boolean not null default false,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);

create table if not exists public.produtos (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  categoria  text not null default 'Acessórios'
             check (categoria in ('Sedas','Tabacos','Piteiras','Isqueiros','Acessórios','Outros')),
  preco      numeric(10,2) not null default 0 check (preco >= 0),
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);

create sequence if not exists public.pedidos_numero_seq start 1001;

create table if not exists public.pedidos (
  id               uuid primary key default gen_random_uuid(),
  numero           integer not null unique default nextval('public.pedidos_numero_seq'),
  cliente_id       uuid not null references public.clientes(id) on delete restrict,
  status           text not null default 'novo'
                   check (status in ('novo','confirmado','em_preparo','saiu_entrega','entregue','cancelado')),
  tipo_entrega     text not null default 'entrega' check (tipo_entrega in ('entrega','retirada')),
  endereco_entrega text,
  forma_pagamento  text check (forma_pagamento in ('pix','dinheiro','cartao_credito','cartao_debito')),
  troco_para       numeric(10,2),
  subtotal         numeric(10,2) not null default 0,
  desconto         numeric(10,2) not null default 0 check (desconto >= 0),
  taxa_entrega     numeric(10,2) not null default 0 check (taxa_entrega >= 0),
  total            numeric(10,2) not null default 0,
  observacoes      text,
  origem           text not null default 'whatsapp' check (origem in ('whatsapp','manual','loja','instagram')),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);

create table if not exists public.pedido_itens (
  id              uuid primary key default gen_random_uuid(),
  pedido_id       uuid not null references public.pedidos(id) on delete cascade,
  produto_id      uuid references public.produtos(id) on delete set null,
  produto         text not null,                 -- nome gravado no momento da venda
  categoria       text,
  quantidade      integer not null default 1 check (quantidade > 0),
  preco_unitario  numeric(10,2) not null default 0 check (preco_unitario >= 0),
  subtotal        numeric(10,2) generated always as (quantidade * preco_unitario) stored
);

-- Chave secreta que o agente de WhatsApp usa (não é exposta pela API)
create table if not exists public.agente_config (
  id     int primary key default 1 check (id = 1),
  chave  text not null default encode(gen_random_bytes(24), 'hex')
);
insert into public.agente_config (id) values (1) on conflict do nothing;

create index if not exists idx_pedidos_cliente on public.pedidos(cliente_id);
create index if not exists idx_pedidos_status  on public.pedidos(status);
create index if not exists idx_pedidos_criado  on public.pedidos(criado_em desc);
create index if not exists idx_itens_pedido    on public.pedido_itens(pedido_id);
create index if not exists idx_clientes_nome   on public.clientes(lower(nome));

-- ---------------------------------------------------------------------
-- 2. TRIGGERS (totais e datas automáticas)
-- ---------------------------------------------------------------------

create or replace function public.tg_atualizado_em() returns trigger
language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;

drop trigger if exists t_clientes_upd on public.clientes;
create trigger t_clientes_upd before update on public.clientes
for each row execute function public.tg_atualizado_em();

-- total do pedido = subtotal - desconto + taxa (nunca negativo)
create or replace function public.tg_pedido_total() returns trigger
language plpgsql as $$
begin
  new.total := greatest(0, coalesce(new.subtotal,0) - coalesce(new.desconto,0) + coalesce(new.taxa_entrega,0));
  new.atualizado_em := now();
  return new;
end $$;

drop trigger if exists t_pedidos_total on public.pedidos;
create trigger t_pedidos_total before insert or update on public.pedidos
for each row execute function public.tg_pedido_total();

-- subtotal do pedido = soma dos itens
create or replace function public.tg_itens_recalc() returns trigger
language plpgsql as $$
declare pid uuid := coalesce(new.pedido_id, old.pedido_id);
begin
  update public.pedidos
     set subtotal = coalesce((select sum(subtotal) from public.pedido_itens where pedido_id = pid), 0)
   where id = pid;
  return null;
end $$;

drop trigger if exists t_itens_recalc on public.pedido_itens;
create trigger t_itens_recalc after insert or update or delete on public.pedido_itens
for each row execute function public.tg_itens_recalc();

-- ---------------------------------------------------------------------
-- 3. VIEW: resumo do cliente (qtd. de pedidos, total gasto, último pedido)
-- ---------------------------------------------------------------------

create or replace view public.clientes_resumo
with (security_invoker = true) as
select c.*,
       count(p.id) filter (where p.status <> 'cancelado')                 as total_pedidos,
       coalesce(sum(p.total) filter (where p.status <> 'cancelado'), 0)   as total_gasto,
       max(p.criado_em)                                                   as ultimo_pedido_em
from public.clientes c
left join public.pedidos p on p.cliente_id = c.id
group by c.id;

-- ---------------------------------------------------------------------
-- 4. SEGURANÇA (RLS): só usuários logados no CRM acessam os dados
-- ---------------------------------------------------------------------

alter table public.clientes      enable row level security;
alter table public.produtos      enable row level security;
alter table public.pedidos       enable row level security;
alter table public.pedido_itens  enable row level security;
alter table public.agente_config enable row level security;   -- sem policy = ninguém lê pela API

do $$
declare t text;
begin
  foreach t in array array['clientes','produtos','pedidos','pedido_itens'] loop
    execute format('drop policy if exists equipe_total on public.%I', t);
    execute format('create policy equipe_total on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

revoke all on public.agente_config from anon, authenticated;
grant select, insert, update, delete on public.clientes, public.produtos, public.pedidos, public.pedido_itens to authenticated;
grant select on public.clientes_resumo to authenticated;
grant usage on sequence public.pedidos_numero_seq to authenticated;

-- ---------------------------------------------------------------------
-- 5. FUNÇÕES DO AGENTE DE WHATSAPP (chamadas via /rest/v1/rpc/...)
--    Todas exigem p_chave = agente_config.chave
-- ---------------------------------------------------------------------

create or replace function public._agente_validar(p_chave text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_chave is null or not exists (select 1 from public.agente_config where chave = p_chave) then
    raise exception 'chave do agente inválida' using errcode = '28000';
  end if;
end $$;

-- Normaliza telefone: só dígitos e sempre com DDI 55 (ex: 5531999998888)
create or replace function public._fone(p text) returns text
language sql immutable as $$
  select case
    when d is null then null
    when length(d) in (10, 11) then '55' || d
    else d end
  from (select nullif(regexp_replace(coalesce(p,''), '\D', '', 'g'), '') d) x
$$;

-- 5.1 Buscar cliente pelo telefone (com histórico) --------------------
create or replace function public.agente_buscar_cliente(p_chave text, p_telefone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform public._agente_validar(p_chave);
  select jsonb_build_object(
           'encontrado', true,
           'cliente', to_jsonb(cr) - 'tags',
           'ultimos_pedidos', coalesce((
             select jsonb_agg(x order by x->>'criado_em' desc) from (
               select jsonb_build_object(
                        'numero', p.numero, 'status', p.status, 'total', p.total,
                        'criado_em', p.criado_em,
                        'itens', (select jsonb_agg(jsonb_build_object('produto', i.produto, 'quantidade', i.quantidade))
                                    from public.pedido_itens i where i.pedido_id = p.id)) x
               from public.pedidos p where p.cliente_id = cr.id
               order by p.criado_em desc limit 5) s), '[]'::jsonb))
    into r
    from public.clientes_resumo cr
   where cr.telefone = public._fone(p_telefone);
  return coalesce(r, jsonb_build_object('encontrado', false));
end $$;

-- 5.2 Criar/atualizar cliente (upsert pelo telefone) ------------------
create or replace function public.agente_salvar_cliente(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_fone text := public._fone(p_dados->>'telefone'); v_id uuid;
begin
  perform public._agente_validar(p_chave);
  if v_fone is null then raise exception 'telefone é obrigatório'; end if;

  insert into public.clientes as c
    (nome, telefone, email, data_nascimento, maior_idade, endereco, bairro, cidade, ponto_referencia, observacoes, origem)
  values (
    coalesce(nullif(p_dados->>'nome',''), 'Cliente WhatsApp'),
    v_fone,
    nullif(lower(p_dados->>'email'),''),
    nullif(p_dados->>'data_nascimento','')::date,
    coalesce((p_dados->>'maior_idade')::boolean, false),
    nullif(p_dados->>'endereco',''),
    nullif(p_dados->>'bairro',''),
    coalesce(nullif(p_dados->>'cidade',''), 'Ouro Preto'),
    nullif(p_dados->>'ponto_referencia',''),
    nullif(p_dados->>'observacoes',''),
    'whatsapp')
  on conflict (telefone) do update set
    nome             = coalesce(nullif(excluded.nome,'Cliente WhatsApp'), c.nome),
    email            = coalesce(excluded.email, c.email),
    data_nascimento  = coalesce(excluded.data_nascimento, c.data_nascimento),
    maior_idade      = c.maior_idade or excluded.maior_idade,
    endereco         = coalesce(excluded.endereco, c.endereco),
    bairro           = coalesce(excluded.bairro, c.bairro),
    cidade           = coalesce(nullif(p_dados->>'cidade',''), c.cidade),
    ponto_referencia = coalesce(excluded.ponto_referencia, c.ponto_referencia),
    observacoes      = coalesce(excluded.observacoes, c.observacoes)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'cliente_id', v_id);
end $$;

-- 5.3 Registrar pedido completo ---------------------------------------
-- p_dados = { telefone, nome, email, endereco, ..., maior_idade,
--             tipo_entrega, forma_pagamento, troco_para, taxa_entrega, desconto, observacoes,
--             itens: [ { produto, quantidade, preco_unitario?, categoria? } ] }
create or replace function public.agente_registrar_pedido(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_cli uuid; v_ped uuid; v_num int; v_total numeric; v_item jsonb; v_prod record;
  v_nasc date; v_maior boolean; v_bloq boolean; v_end text;
begin
  perform public._agente_validar(p_chave);

  if jsonb_typeof(p_dados->'itens') <> 'array' or jsonb_array_length(p_dados->'itens') = 0 then
    raise exception 'o pedido precisa ter ao menos 1 item';
  end if;

  v_cli := (public.agente_salvar_cliente(p_chave, p_dados)->>'cliente_id')::uuid;
  select data_nascimento, maior_idade, bloqueado, endereco into v_nasc, v_maior, v_bloq, v_end
    from public.clientes where id = v_cli;

  -- Venda de produtos de tabacaria é proibida para menores de 18 anos
  if v_nasc is not null and v_nasc > (current_date - interval '18 years') then
    raise exception 'cliente menor de 18 anos — venda não permitida';
  end if;
  if not v_maior and v_nasc is null then
    raise exception 'confirme a maioridade (18+) do cliente antes de registrar o pedido';
  end if;
  if v_bloq then raise exception 'cliente bloqueado — encaminhe para atendimento humano'; end if;

  insert into public.pedidos
    (cliente_id, tipo_entrega, endereco_entrega, forma_pagamento, troco_para, taxa_entrega, desconto, observacoes, origem)
  values (
    v_cli,
    coalesce(nullif(p_dados->>'tipo_entrega',''), 'entrega'),
    coalesce(nullif(p_dados->>'endereco_entrega',''), v_end),
    nullif(p_dados->>'forma_pagamento',''),
    nullif(p_dados->>'troco_para','')::numeric,
    coalesce(nullif(p_dados->>'taxa_entrega','')::numeric, 0),
    coalesce(nullif(p_dados->>'desconto','')::numeric, 0),
    nullif(p_dados->>'observacoes',''),
    'whatsapp')
  returning id, numero into v_ped, v_num;

  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    -- tenta casar com o catálogo para pegar preço/categoria
    select id, nome, categoria, preco into v_prod
      from public.produtos
     where ativo and lower(nome) = lower(trim(v_item->>'produto'))
     limit 1;

    insert into public.pedido_itens (pedido_id, produto_id, produto, categoria, quantidade, preco_unitario)
    values (
      v_ped,
      v_prod.id,
      coalesce(v_prod.nome, trim(v_item->>'produto')),
      coalesce(v_item->>'categoria', v_prod.categoria),
      coalesce((v_item->>'quantidade')::int, 1),
      coalesce(nullif(v_item->>'preco_unitario','')::numeric, v_prod.preco, 0));
  end loop;

  select total into v_total from public.pedidos where id = v_ped;
  return jsonb_build_object('ok', true, 'pedido_id', v_ped, 'numero', v_num, 'total', v_total, 'cliente_id', v_cli);
end $$;

-- 5.4 Catálogo para o agente consultar preços -------------------------
create or replace function public.agente_listar_produtos(p_chave text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._agente_validar(p_chave);
  return coalesce((select jsonb_agg(jsonb_build_object('nome', nome, 'categoria', categoria, 'preco', preco) order by categoria, nome)
                     from public.produtos where ativo), '[]'::jsonb);
end $$;

-- 5.5 Consultar status de um pedido -----------------------------------
create or replace function public.agente_status_pedido(p_chave text, p_telefone text, p_numero int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform public._agente_validar(p_chave);
  select jsonb_build_object('numero', p.numero, 'status', p.status, 'total', p.total, 'criado_em', p.criado_em)
    into r
    from public.pedidos p join public.clientes c on c.id = p.cliente_id
   where c.telefone = public._fone(p_telefone)
     and (p_numero is null or p.numero = p_numero)
   order by p.criado_em desc limit 1;
  return coalesce(r, jsonb_build_object('encontrado', false));
end $$;

-- Permissões: o agente usa a anon key + p_chave; funções internas ficam fechadas
revoke all on function public._agente_validar(text) from public, anon, authenticated;
grant execute on function public.agente_buscar_cliente(text,text)          to anon, authenticated;
grant execute on function public.agente_salvar_cliente(text,jsonb)         to anon, authenticated;
grant execute on function public.agente_registrar_pedido(text,jsonb)       to anon, authenticated;
grant execute on function public.agente_listar_produtos(text)              to anon, authenticated;
grant execute on function public.agente_status_pedido(text,text,int)       to anon, authenticated;

-- Para a tela "Integração" do CRM mostrar a chave (só para usuários logados)
create or replace function public.ver_chave_agente() returns text
language sql security definer set search_path = public as $$
  select chave from public.agente_config where id = 1 and auth.uid() is not null
$$;
create or replace function public.gerar_nova_chave_agente() returns text
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  update public.agente_config set chave = encode(gen_random_bytes(24), 'hex') where id = 1 returning chave into k;
  return k;
end $$;
revoke all on function public.ver_chave_agente()        from public, anon;
revoke all on function public.gerar_nova_chave_agente() from public, anon;
grant execute on function public.ver_chave_agente()        to authenticated;
grant execute on function public.gerar_nova_chave_agente() to authenticated;

-- ---------------------------------------------------------------------
-- 6. TEMPO REAL: pedidos do WhatsApp aparecem no CRM sem recarregar
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.pedidos;  exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.clientes; exception when duplicate_object then null; end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. CATÁLOGO INICIAL (edite os preços depois pelo CRM)
-- ---------------------------------------------------------------------
insert into public.produtos (nome, categoria, preco)
select * from (values
  ('Seda Smoking Brown King Size', 'Sedas',      6.00),
  ('Seda Zomo Perfect Slim',       'Sedas',      5.00),
  ('Seda Bem Bolado Brown',        'Sedas',      5.50),
  ('Tabaco Acrema 25g',            'Tabacos',   18.00),
  ('Tabaco Hi Tobacco 25g',        'Tabacos',   22.00),
  ('Piteira de Papel Bem Bolado',  'Piteiras',   4.00),
  ('Piteira de Vidro',             'Piteiras',  15.00),
  ('Isqueiro BIC Grande',          'Isqueiros',  9.00),
  ('Isqueiro Clipper',             'Isqueiros', 14.00),
  ('Dichavador de Metal 4 partes', 'Acessórios', 35.00),
  ('Bandeja de Metal Média',       'Acessórios', 28.00)
) v(nome, categoria, preco)
where not exists (select 1 from public.produtos);


-- #####################################################################
-- ### site-pedidos.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Integração SITE → CRM: pedidos enviados pelo site (botão "Enviar pedido")
--  Rode DEPOIS do schema.sql: Supabase > SQL Editor > New query > cole tudo > Run
--  (pode rodar mais de uma vez sem problema)
-- =====================================================================

-- 1. Nova origem "site" para clientes e pedidos
alter table public.clientes drop constraint if exists clientes_origem_check;
alter table public.clientes add constraint clientes_origem_check
  check (origem in ('whatsapp','manual','loja','instagram','site'));

alter table public.pedidos drop constraint if exists pedidos_origem_check;
alter table public.pedidos add constraint pedidos_origem_check
  check (origem in ('whatsapp','manual','loja','instagram','site'));

-- 1b. Pedido feito no site com a loja FECHADA: fica registrado como "fora_horario".
--     Não baixa estoque nem conta como venda; se a equipe mudar para "novo", passa a contar.
alter table public.pedidos drop constraint if exists pedidos_status_check;
alter table public.pedidos add constraint pedidos_status_check
  check (status in ('novo','confirmado','em_preparo','saiu_entrega','entregue','cancelado','fora_horario'));

-- status que contam como venda e baixam estoque (cancelado e fora do horário não contam)
create or replace function public._conta_venda(p_status text) returns boolean
language sql immutable as $$ select coalesce(p_status not in ('cancelado','fora_horario'), true) $$;

-- horário da loja: quarta a domingo, 19h às 01h (Brasília); a noite de domingo vai até segunda 01h.
-- O mesmo do site (OPEN_DAYS / OPEN_FROM no script.js). isodow: 1 = segunda … 7 = domingo
-- Atenção: o loja-manual.sql redefine esta função (abrir/fechar a loja pelo CRM). Rodou este arquivo de novo? Rode o loja-manual.sql depois.
create or replace function public.loja_aberta() returns boolean
language sql stable as $$
  select (extract(isodow from h) in (3,4,5,6,7) and extract(hour from h) >= 19)
      or (extract(isodow from h) in (4,5,6,7,1) and extract(hour from h) < 1)
    from (select now() at time zone 'America/Sao_Paulo' as h) t
$$;

-- total de pedidos e total gasto do cliente ignoram cancelados e pedidos fora do horário
create or replace view public.clientes_resumo
with (security_invoker = true) as
select c.*,
       count(p.id) filter (where public._conta_venda(p.status))                 as total_pedidos,
       coalesce(sum(p.total) filter (where public._conta_venda(p.status)), 0)   as total_gasto,
       max(p.criado_em)                                                         as ultimo_pedido_em
from public.clientes c
left join public.pedidos p on p.cliente_id = c.id
group by c.id;

-- 2. Catálogo igual ao do site (produtos.js)
--    site_id = "id" do produto no produtos.js. O CRM cadastra os produtos novos do arquivo;
--    preço, nome e ativo são editados no CRM e o site lê daqui (site_produtos).
alter table public.produtos add column if not exists site_id text unique;
-- Estoque: quantidade disponível. Vazio (null) = sem controle de estoque (sempre disponível).
-- Chegou a 0 = o produto sai do site sozinho (volta quando o estoque for reposto no CRM).
alter table public.produtos add column if not exists estoque integer check (estoque is null or estoque >= 0);
alter table public.produtos drop column if exists em_estoque;   -- versão anterior deste arquivo
alter table public.produtos drop constraint if exists produtos_categoria_check;  -- categorias vêm do site

-- Vitrine pública: o site lê os produtos dele (nome, preço, estoque) e recebe as mudanças em tempo real.
-- A tabela produtos não tem dado sensível; clientes e pedidos continuam fechados.
drop policy if exists vitrine_publica on public.produtos;
create policy vitrine_publica on public.produtos for select to anon using (site_id is not null);
grant select on public.produtos to anon;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.produtos; exception when duplicate_object then null; end;
  end if;
end $$;

-- os produtos de exemplo do schema.sql não existem no site: ficam inativos (não somem dos pedidos antigos)
update public.produtos set ativo = false
 where site_id is null and nome in (
   'Seda Smoking Brown King Size','Seda Zomo Perfect Slim','Seda Bem Bolado Brown','Tabaco Acrema 25g',
   'Tabaco Hi Tobacco 25g','Piteira de Papel Bem Bolado','Piteira de Vidro','Isqueiro BIC Grande',
   'Isqueiro Clipper','Dichavador de Metal 4 partes','Bandeja de Metal Média');

-- Preços/nomes/ativos que o site usa ao abrir (público: só dados de vitrine, nada de clientes)
create or replace function public.site_produtos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', site_id, 'nome', nome, 'preco', preco, 'ativo', ativo, 'estoque', estoque)), '[]'::jsonb)
    from public.produtos where site_id is not null
$$;
revoke all on function public.site_produtos() from public;
grant execute on function public.site_produtos() to anon, authenticated;

-- O agente de WhatsApp só oferece o que tem em estoque
create or replace function public.agente_listar_produtos(p_chave text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._agente_validar(p_chave);
  return coalesce((select jsonb_agg(jsonb_build_object('nome', nome, 'categoria', categoria, 'preco', preco, 'estoque', estoque)
                                    order by categoria, nome)
                     from public.produtos where ativo and (estoque is null or estoque > 0)), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Baixa automática de estoque
--   pedido criado (site, agente ou CRM) → desconta; pedido cancelado → devolve;
--   pedido "descancelado" → desconta de novo.
--   pedido_itens.componentes = {site_id: qtd por unidade} para combos/kits
--   (ex.: "Combo 3 Sedas King" = {"seda-king": 3}); sem componentes, desconta o próprio produto.
-- ---------------------------------------------------------------------
alter table public.pedido_itens add column if not exists componentes jsonb;
alter table public.produtos     add column if not exists componentes jsonb;  -- combos do site (o CRM preenche pelo produtos.js)

create or replace function public._mover_estoque(p_item public.pedido_itens, p_sinal int) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v text; v_comp jsonb;
begin
  v_comp := coalesce(p_item.componentes, (select componentes from public.produtos where id = p_item.produto_id));
  if v_comp is not null and jsonb_typeof(v_comp) = 'object' then
    for k, v in select * from jsonb_each_text(v_comp) loop
      update public.produtos
         set estoque = greatest(estoque + p_sinal * v::int * p_item.quantidade, 0)
       where site_id = k and estoque is not null;
    end loop;
  elsif p_item.produto_id is not null then
    update public.produtos
       set estoque = greatest(estoque + p_sinal * p_item.quantidade, 0)
     where id = p_item.produto_id and estoque is not null;
  end if;
end $$;
revoke all on function public._mover_estoque(public.pedido_itens, int) from public, anon, authenticated;

create or replace function public.tg_itens_estoque() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  select status into v_status from public.pedidos where id = coalesce(new.pedido_id, old.pedido_id);
  if public._conta_venda(v_status) then                 -- pedido apagado (null) também devolve
    if tg_op = 'INSERT' then perform public._mover_estoque(new, -1);
    else perform public._mover_estoque(old, 1); end if;
  end if;
  return null;
end $$;
drop trigger if exists t_itens_estoque on public.pedido_itens;
create trigger t_itens_estoque after insert or delete on public.pedido_itens
for each row execute function public.tg_itens_estoque();

create or replace function public.tg_pedido_estoque() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.pedido_itens;
begin
  -- saiu de uma situação que conta (ex.: cancelou) → devolve; entrou (ex.: fora do horário → novo) → desconta
  if public._conta_venda(old.status) and not public._conta_venda(new.status) then
    for i in select * from public.pedido_itens where pedido_id = new.id loop perform public._mover_estoque(i, 1); end loop;
  elsif not public._conta_venda(old.status) and public._conta_venda(new.status) then
    for i in select * from public.pedido_itens where pedido_id = new.id loop perform public._mover_estoque(i, -1); end loop;
  end if;
  return null;
end $$;
drop trigger if exists t_pedido_estoque on public.pedidos;
create trigger t_pedido_estoque after update of status on public.pedidos
for each row execute function public.tg_pedido_estoque();

-- ---------------------------------------------------------------------
-- OFERTAS RELÂMPAGO (criadas no CRM, aparecem no topo do site entre início e fim)
-- ---------------------------------------------------------------------
create table if not exists public.ofertas (
  id         uuid primary key default gen_random_uuid(),
  titulo     text not null default 'Oferta relâmpago',
  subtitulo  text,
  inicio     timestamptz not null,
  fim        timestamptz not null,
  ativo      boolean not null default true,          -- false = pausada (some do site)
  criado_em  timestamptz not null default now(),
  constraint ofertas_periodo check (fim > inicio)
);
create table if not exists public.oferta_itens (
  oferta_id     uuid not null references public.ofertas(id) on delete cascade,
  site_id       text not null,                          -- "id" do produto no produtos.js
  preco_oferta  numeric(10,2) not null check (preco_oferta >= 0),
  primary key (oferta_id, site_id)
);
create index if not exists idx_ofertas_fim on public.ofertas(fim);

alter table public.ofertas      enable row level security;
alter table public.oferta_itens enable row level security;
drop policy if exists equipe_total on public.ofertas;
drop policy if exists equipe_total on public.oferta_itens;
create policy equipe_total on public.ofertas      for all to authenticated using (true) with check (true);
create policy equipe_total on public.oferta_itens for all to authenticated using (true) with check (true);
-- o site só lê (e recebe em tempo real) ofertas; não tem dado de cliente
drop policy if exists vitrine_publica on public.ofertas;
drop policy if exists vitrine_publica on public.oferta_itens;
create policy vitrine_publica on public.ofertas      for select to anon using (true);
create policy vitrine_publica on public.oferta_itens for select to anon using (true);
grant select, insert, update, delete on public.ofertas, public.oferta_itens to authenticated;
grant select on public.ofertas, public.oferta_itens to anon;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.ofertas;      exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.oferta_itens; exception when duplicate_object then null; end;
  end if;
end $$;

-- preço de oferta valendo AGORA para um produto do site (null = sem oferta). Várias ofertas: a menor.
create or replace function public._preco_oferta(p_site_id text) returns numeric
language sql stable security definer set search_path = public as $$
  select min(i.preco_oferta)
    from public.oferta_itens i join public.ofertas o on o.id = i.oferta_id
   where i.site_id = p_site_id and o.ativo and now() >= o.inicio and now() < o.fim
$$;
revoke all on function public._preco_oferta(text) from public, anon, authenticated;

-- mesma coisa para um item de pedido, com tolerância de 2 minutos depois do fim da oferta quando
-- o cliente viu o preço dela no site (p_visto = preço que o site mandou no item)
create or replace function public._preco_oferta(p_site_id text, p_visto numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select min(i.preco_oferta)
    from public.oferta_itens i join public.ofertas o on o.id = i.oferta_id
   where i.site_id = p_site_id and o.ativo and now() >= o.inicio
     and (now() < o.fim
          or (now() < o.fim + interval '2 minutes' and p_visto is not null and p_visto <= i.preco_oferta))
$$;
revoke all on function public._preco_oferta(text, numeric) from public, anon, authenticated;

-- ofertas no ar e agendadas (próximos 7 dias) para o site; "agora" acerta o relógio do celular
create or replace function public.site_ofertas() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('agora', now(), 'ofertas', coalesce(jsonb_agg(x order by x->>'inicio'), '[]'::jsonb))
    from (select jsonb_build_object('id', o.id, 'titulo', o.titulo, 'subtitulo', o.subtitulo, 'inicio', o.inicio, 'fim', o.fim,
                   'itens', coalesce((select jsonb_agg(jsonb_build_object('id', i.site_id, 'preco', i.preco_oferta))
                                        from public.oferta_itens i where i.oferta_id = o.id), '[]'::jsonb)) x
            from public.ofertas o
           where o.ativo and o.fim > now() and o.inicio < now() + interval '7 days') s
$$;
revoke all on function public.site_ofertas() from public;
grant execute on function public.site_ofertas() to anon, authenticated;

-- ---------------------------------------------------------------------
-- KIT PRIME DO MÊS (assinatura): 1 seda + 1 piteira + 1 isqueiro personalizado por um preço fixo (R$ 29,90).
--   Todo dia 1 o kit do mês é montado sozinho com os produtos de MAIOR ESTOQUE de cada categoria
--   (pg_cron às 00:01 de Brasília; se o cron não estiver ligado, o 1º acesso ao site no mês já monta).
--   No CRM (menu Kit do Mês): trocar os itens do mês, escolher quais produtos podem entrar,
--   mudar o preço e tirar o kit do site.
--   No pedido, o kit tem id "kit-mensal": preço e itens vêm daqui (nunca do navegador) e o
--   estoque baixa de cada item.
-- ---------------------------------------------------------------------
create table if not exists public.kit_config (
  id             int primary key default 1 check (id = 1),
  preco          numeric(10,2) not null default 29.90 check (preco > 0),
  ativo          boolean not null default true,    -- false = o kit some do site
  automatico     boolean not null default true,    -- dia 1 monta pelo estoque (false = repete o kit do mês anterior)
  sedas          text[] not null default '{}',     -- site_ids que podem entrar no kit (vazio = toda a categoria)
  piteiras       text[] not null default '{}',
  isqueiros      text[] not null default '{}',
  atualizado_em  timestamptz not null default now()
);
insert into public.kit_config (id) values (1) on conflict do nothing;

create table if not exists public.kit_meses (
  mes            date primary key check (extract(day from mes) = 1),   -- 1º dia do mês
  seda           text not null,                    -- site_id de cada item
  piteira        text not null,
  isqueiro       text not null,
  origem         text not null default 'auto' check (origem in ('auto','manual')),
  atualizado_em  timestamptz not null default now()
);

alter table public.kit_config enable row level security;
alter table public.kit_meses  enable row level security;
drop policy if exists equipe_total on public.kit_config;
drop policy if exists equipe_total on public.kit_meses;
create policy equipe_total on public.kit_config for all to authenticated using (true) with check (true);
create policy equipe_total on public.kit_meses  for all to authenticated using (true) with check (true);
-- o site só lê (tempo real); não tem dado de cliente
drop policy if exists vitrine_publica on public.kit_config;
drop policy if exists vitrine_publica on public.kit_meses;
create policy vitrine_publica on public.kit_config for select to anon using (true);
create policy vitrine_publica on public.kit_meses  for select to anon using (true);
grant select, insert, update, delete on public.kit_config, public.kit_meses to authenticated;
grant select on public.kit_config, public.kit_meses to anon;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.kit_config; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.kit_meses;  exception when duplicate_object then null; end;
  end if;
end $$;

-- mês corrente no horário de Brasília (1º dia)
create or replace function public._kit_mes_atual() returns date
language sql stable as $$ select date_trunc('month', now() at time zone 'America/Sao_Paulo')::date $$;

-- produto de MAIOR ESTOQUE da categoria (ativo, com estoque, sem ser combo).
-- Empate: evita repetir o do mês anterior. Estoque vazio (sem controle) só entra se nenhum tiver estoque contado.
create or replace function public._kit_escolher(p_categoria text, p_permitidos text[], p_evitar text)
returns text language sql stable security definer set search_path = public as $$
  select site_id from public.produtos
   where site_id is not null and ativo and componentes is null and categoria = p_categoria
     and (coalesce(cardinality(p_permitidos), 0) = 0 or site_id = any(p_permitidos))
     and (estoque is null or estoque > 0)
   order by estoque desc nulls last, site_id is not distinct from p_evitar, nome
   limit 1
$$;
revoke all on function public._kit_escolher(text, text[], text) from public, anon, authenticated;

-- o que a montagem automática escolheria para um mês (não grava). Sem nada em estoque, repete o item anterior.
create or replace function public.kit_sugestao(p_mes date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', coalesce(p_mes, public._kit_mes_atual()))::date;
  c public.kit_config; a public.kit_meses;
begin
  select * into c from public.kit_config where id = 1;
  select * into a from public.kit_meses where mes < v_mes order by mes desc limit 1;
  return jsonb_build_object('mes', v_mes,
    'seda',     coalesce(public._kit_escolher('Sedas',     c.sedas,     a.seda),     a.seda),
    'piteira',  coalesce(public._kit_escolher('Piteiras',  c.piteiras,  a.piteira),  a.piteira),
    'isqueiro', coalesce(public._kit_escolher('Isqueiros', c.isqueiros, a.isqueiro), a.isqueiro));
end $$;
revoke all on function public.kit_sugestao(date) from public, anon;
grant execute on function public.kit_sugestao(date) to authenticated;

-- monta o kit do mês (roda sozinho todo dia 1). Mês já montado (ex.: definido à mão no CRM) não muda,
-- a não ser com p_refazer = true (botão "Remontar pelo estoque" no CRM).
create or replace function public.kit_montar(p_mes date default null, p_refazer boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', coalesce(p_mes, public._kit_mes_atual()))::date;
  c public.kit_config; a public.kit_meses; s jsonb;
begin
  if not p_refazer then
    if exists (select 1 from public.kit_meses where mes = v_mes) then
      return (select to_jsonb(k) from public.kit_meses k where mes = v_mes);
    end if;
    select * into c from public.kit_config where id = 1;
    if not coalesce(c.automatico, true) then                    -- automático desligado: repete o kit anterior
      select * into a from public.kit_meses where mes < v_mes order by mes desc limit 1;
      if found then
        insert into public.kit_meses (mes, seda, piteira, isqueiro, origem)
        values (v_mes, a.seda, a.piteira, a.isqueiro, 'manual') on conflict (mes) do nothing;
        return (select to_jsonb(k) from public.kit_meses k where mes = v_mes);
      end if;
    end if;
  end if;

  s := public.kit_sugestao(v_mes);
  if s->>'seda' is null or s->>'piteira' is null or s->>'isqueiro' is null then
    raise exception 'sem produto em estoque para montar o kit (precisa de 1 seda, 1 piteira e 1 isqueiro)';
  end if;
  insert into public.kit_meses as k (mes, seda, piteira, isqueiro, origem)
  values (v_mes, s->>'seda', s->>'piteira', s->>'isqueiro', 'auto')
  on conflict (mes) do update set seda = excluded.seda, piteira = excluded.piteira, isqueiro = excluded.isqueiro,
                                  origem = 'auto', atualizado_em = now()
    where p_refazer;
  return (select to_jsonb(k) from public.kit_meses k where mes = v_mes);
end $$;
revoke all on function public.kit_montar(date, boolean) from public, anon;
grant execute on function public.kit_montar(date, boolean) to authenticated;

-- kit vigente agora (o do mês; se ainda não montou, o último que existir)
create or replace function public._kit_vigente() returns public.kit_meses
language sql stable security definer set search_path = public as $$
  select * from public.kit_meses where mes <= public._kit_mes_atual() order by mes desc limit 1
$$;
revoke all on function public._kit_vigente() from public, anon, authenticated;

-- Site: kit do mês (preço e itens). No 1º acesso do mês, se o cron ainda não montou, monta aqui.
create or replace function public.site_kit() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.kit_config; k public.kit_meses;
begin
  select * into c from public.kit_config where id = 1;
  if not found or not c.ativo then return jsonb_build_object('ativo', false); end if;
  if not exists (select 1 from public.kit_meses where mes = public._kit_mes_atual()) then
    begin perform public.kit_montar(); exception when others then null; end;   -- sem estoque: segue com o anterior
  end if;
  k := public._kit_vigente();
  if k.mes is null then return jsonb_build_object('ativo', false); end if;
  return jsonb_build_object('ativo', true, 'preco', c.preco, 'mes', public._kit_mes_atual(),
                            'seda', k.seda, 'piteira', k.piteira, 'isqueiro', k.isqueiro);
end $$;
revoke all on function public.site_kit() from public;
grant execute on function public.site_kit() to anon, authenticated;

-- Agendamento: todo dia 1 às 00:01 de Brasília (03:01 UTC). Sem pg_cron, o site monta no 1º acesso do mês.
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('zoo-kit-do-mes', '1 3 1 * *', 'select public.kit_montar()');
exception when others then
  raise notice 'pg_cron indisponível (%): o kit será montado no 1º acesso ao site de cada mês', sqlerrm;
end $$;

-- já deixa o kit do mês atual montado
do $$ begin perform public.kit_montar(); exception when others then raise notice 'Kit do mês: %', sqlerrm; end $$;

-- 3. Função pública chamada pelo site (só grava, nunca devolve dados de clientes)
-- p_dados = { nome, telefone, cep, rua, numero, bairro, cidade, referencia,
--             pagamento ('Pix'|'Crédito'|'Débito'|'Dinheiro'), taxa_entrega, maior_idade,
--             itens: [ { id, produto, quantidade, preco_unitario, categoria } ] }
-- O Kit Prime do Mês vai com id "kit-mensal": preço e itens vêm do kit vigente (kit_config / kit_meses).

-- Item do pedido do site → produto do catálogo (preço/categoria vêm do CRM, não do navegador).
-- componentes: do produto (combo do catálogo) ou, no Kit do Mês, os itens do kit vigente.
create or replace function public._site_item(p_item jsonb)
returns table (id uuid, site_id text, nome text, categoria text, preco numeric, componentes jsonb)
language plpgsql stable security definer set search_path = public as $$
declare k public.kit_meses; c public.kit_config;
begin
  if p_item->>'id' = 'kit-mensal' then
    select * into c from public.kit_config where kit_config.id = 1;
    k := public._kit_vigente();
    if c.id is null or not c.ativo or k.mes is null then raise exception 'o Kit Prime do Mês não está disponível agora'; end if;
    return query
      select null::uuid, null::text,
             'Kit Prime do Mês ' || to_char(public._kit_mes_atual(), 'MM/YYYY') || ' (' ||
               concat_ws(' + ', (select x.nome from public.produtos x where x.site_id = k.seda),
                                (select x.nome from public.produtos x where x.site_id = k.piteira),
                                (select x.nome from public.produtos x where x.site_id = k.isqueiro) || ' personalizado') || ')',
             'Kit do Mês'::text, c.preco, jsonb_build_object(k.seda, 1, k.piteira, 1, k.isqueiro, 1);
    return;
  end if;
  return query
    select p.id, p.site_id, p.nome, p.categoria,
           coalesce(public._preco_oferta(p.site_id, nullif(p_item->>'preco_unitario', '')::numeric), p.preco),   -- oferta no ar (ou até 2 min depois do fim, se o cliente viu o preço dela)
           p.componentes
      from public.produtos p
     where p.ativo and (p.site_id = p_item->>'id' or lower(p.nome) = lower(trim(p_item->>'produto')))
     order by (p.site_id = p_item->>'id') desc nulls last
     limit 1;
  if not found then
    return query select null::uuid, null::text, null::text, null::text, null::numeric, null::jsonb;
  end if;
end $$;
revoke all on function public._site_item(jsonb) from public, anon, authenticated;

create or replace function public.site_registrar_pedido(p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_fone text := public._fone(p_dados->>'telefone');
  v_nome text := left(nullif(trim(p_dados->>'nome'), ''), 120);
  v_end  text;
  v_cli uuid; v_ped uuid; v_num int; v_total numeric; v_item jsonb; v_prod record;
  v_bloq boolean; v_qtd int; v_pag text;
  v_precisa jsonb := '{}'; k text; v text; v_nome_p text; v_estoque int; v_ativo boolean;
  v_fora boolean := not public.loja_aberta();   -- loja fechada agora: pedido fica "fora_horario"
begin
  -- validações básicas (a função é pública, então nada de confiar no navegador)
  if v_fone is null or length(v_fone) not between 12 and 13 then
    raise exception 'informe um WhatsApp válido com DDD';
  end if;
  if v_nome is null then raise exception 'informe seu nome'; end if;
  if coalesce((p_dados->>'maior_idade')::boolean, false) is not true then
    raise exception 'venda permitida somente para maiores de 18 anos';
  end if;
  if jsonb_typeof(p_dados->'itens') is distinct from 'array'
     or jsonb_array_length(p_dados->'itens') = 0
     or jsonb_array_length(p_dados->'itens') > 30 then
    raise exception 'pedido sem itens válidos';
  end if;

  -- estoque: soma o que o pedido consome de cada produto (combos/kits pelos componentes) e confere
  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    v_qtd := least(greatest(coalesce((v_item->>'quantidade')::int, 1), 1), 50);
    select * into v_prod from public._site_item(v_item);
    if v_prod.componentes is not null then
      for k, v in select * from jsonb_each_text(v_prod.componentes) loop
        v_precisa := jsonb_set(v_precisa, array[k], to_jsonb(coalesce((v_precisa->>k)::int, 0) + v::int * v_qtd));
      end loop;
    elsif v_prod.site_id is not null then
      v_precisa := jsonb_set(v_precisa, array[v_prod.site_id], to_jsonb(coalesce((v_precisa->>v_prod.site_id)::int, 0) + v_qtd));
    end if;
  end loop;
  for k, v in select * from jsonb_each_text(v_precisa) loop
    select nome, estoque, ativo into v_nome_p, v_estoque, v_ativo from public.produtos where site_id = k;
    if found and (not v_ativo or v_estoque = 0) then
      raise exception 'produto esgotado: %', v_nome_p;
    elsif found and v_estoque < v::int then
      raise exception 'estoque insuficiente de %: restam %', v_nome_p, v_estoque;
    end if;
  end loop;

  v_end := left(concat_ws(', ',
             nullif(trim(concat_ws(', ', nullif(p_dados->>'rua',''), nullif(p_dados->>'numero',''))), ''),
             case when nullif(p_dados->>'cep','') is not null then 'CEP ' || (p_dados->>'cep') end), 250);

  -- cliente: cria ou completa pelo telefone (campos vazios não apagam dados)
  insert into public.clientes as c (nome, telefone, maior_idade, endereco, bairro, cidade, ponto_referencia, origem)
  values (v_nome, v_fone, true, v_end,
          left(nullif(p_dados->>'bairro',''), 80),
          coalesce(left(nullif(p_dados->>'cidade',''), 80), 'Ouro Preto'),
          left(nullif(p_dados->>'referencia',''), 200),
          'site')
  on conflict (telefone) do update set
    nome             = coalesce(excluded.nome, c.nome),
    maior_idade      = true,
    endereco         = coalesce(excluded.endereco, c.endereco),
    bairro           = coalesce(excluded.bairro, c.bairro),
    cidade           = coalesce(excluded.cidade, c.cidade),
    ponto_referencia = coalesce(excluded.ponto_referencia, c.ponto_referencia)
  returning id, bloqueado into v_cli, v_bloq;

  if v_bloq then raise exception 'não foi possível registrar o pedido pelo site'; end if;

  -- anti-spam: no máximo 3 pedidos do site por telefone a cada 10 minutos
  if (select count(*) from public.pedidos
       where cliente_id = v_cli and origem = 'site' and criado_em > now() - interval '10 minutes') >= 3 then
    raise exception 'muitos pedidos em sequência, aguarde alguns minutos';
  end if;

  v_pag := case lower(coalesce(p_dados->>'pagamento',''))
             when 'pix' then 'pix' when 'dinheiro' then 'dinheiro'
             when 'crédito' then 'cartao_credito' when 'credito' then 'cartao_credito'
             when 'débito' then 'cartao_debito'  when 'debito' then 'cartao_debito'
           end;

  insert into public.pedidos
    (cliente_id, status, tipo_entrega, endereco_entrega, forma_pagamento, taxa_entrega, observacoes, origem)
  values (
    v_cli, case when v_fora then 'fora_horario' else 'novo' end, 'entrega',
    left(concat_ws(' · ', v_end, nullif(p_dados->>'bairro',''), nullif(p_dados->>'cidade','')), 300),
    v_pag,
    least(greatest(coalesce(nullif(p_dados->>'taxa_entrega','')::numeric, 0), 0), 30),
    case when nullif(p_dados->>'referencia','') is not null then 'Referência: ' || left(p_dados->>'referencia', 200) end,
    'site')
  returning id, numero into v_ped, v_num;

  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    v_qtd := least(greatest(coalesce((v_item->>'quantidade')::int, 1), 1), 50);
    select * into v_prod from public._site_item(v_item);

    -- a baixa de estoque acontece no trigger t_itens_estoque
    insert into public.pedido_itens (pedido_id, produto_id, produto, categoria, quantidade, preco_unitario, componentes)
    values (
      v_ped,
      v_prod.id,
      coalesce(v_prod.nome, left(trim(v_item->>'produto'), 150)),
      coalesce(v_prod.categoria, left(v_item->>'categoria', 40)),
      v_qtd,
      coalesce(v_prod.preco, greatest(coalesce(nullif(v_item->>'preco_unitario','')::numeric, 0), 0)),
      case when v_prod.id is null then v_prod.componentes end);  -- kit: guarda os itens para dar baixa
  end loop;

  select total into v_total from public.pedidos where id = v_ped;
  return jsonb_build_object('ok', true, 'numero', v_num, 'total', v_total, 'fora_horario', v_fora);
end $$;

revoke all on function public.site_registrar_pedido(jsonb) from public;
grant execute on function public.site_registrar_pedido(jsonb) to anon, authenticated;

-- Faz a API do Supabase enxergar as colunas/funções novas na hora (evita o erro "schema cache")
notify pgrst, 'reload schema';


-- #####################################################################
-- ### perfumaria.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · PERFUMARIA (decants + ajustes do CRM para perfumes)
--  Rode no Supabase > SQL Editor DEPOIS do schema.sql e do site-pedidos.sql.
--  Pode rodar de novo quantas vezes quiser.
--
--  1. Clientes: sem regra de maioridade (era da tabacaria). Data de nascimento = aniversário.
--  2. Tira do catálogo os produtos de exemplo da tabacaria que vieram no schema.sql.
--  3. Decants: cada perfume tem um frasco aberto (decant_frascos) com os ml que sobram.
--     - decant vendido (site, agente ou CRM) desconta os ml sozinho; pedido cancelado devolve;
--     - o estoque de cada decant (5/10/15 ml) = quantos ainda rendem do frasco;
--     - "Abrir frasco" no CRM soma os ml de um frasco novo e pode tirar 1 frasco lacrado do estoque.
--  Os decants são os produtos com site_id "<perfume>|Decant <N> ml" (vêm do produtos.js).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Clientes
-- ---------------------------------------------------------------------
alter table public.clientes alter column maior_idade set default true;
alter table public.clientes alter column cidade drop default;
update public.clientes set maior_idade = true where not maior_idade;

-- o agente e o site ainda mandam/conferem "maior_idade": fica sempre true para não recusar pedido
create or replace function public.tg_clientes_maior_idade() returns trigger
language plpgsql as $$
begin
  new.maior_idade := true;
  return new;
end $$;
drop trigger if exists t_clientes_maior_idade on public.clientes;
create trigger t_clientes_maior_idade before insert or update on public.clientes
for each row execute function public.tg_clientes_maior_idade();

-- ---------------------------------------------------------------------
-- 2. Produtos de exemplo da tabacaria (só os que não são do site e nunca foram vendidos)
-- ---------------------------------------------------------------------
delete from public.produtos p
 where p.site_id is null
   and p.categoria in ('Sedas','Tabacos','Piteiras','Isqueiros','Acessórios')
   and not exists (select 1 from public.pedido_itens i where i.produto_id = p.id);
update public.produtos set ativo = false
 where site_id is null and categoria in ('Sedas','Tabacos','Piteiras','Isqueiros');

-- ---------------------------------------------------------------------
-- 3. Decants
-- ---------------------------------------------------------------------
create table if not exists public.decant_frascos (
  perfume_id       text primary key,                 -- parte do site_id antes do "|" (ex.: "atheeri")
  ml_restante      numeric(7,1) not null default 0 check (ml_restante >= 0),
  ml_frasco        numeric(7,1) not null default 100 check (ml_frasco > 0),  -- tamanho do último frasco aberto
  frascos_abertos  integer not null default 0,
  aberto_em        timestamptz,
  atualizado_em    timestamptz not null default now()
);
alter table public.decant_frascos enable row level security;
drop policy if exists "equipe decant_frascos" on public.decant_frascos;
create policy "equipe decant_frascos" on public.decant_frascos
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.decant_frascos to authenticated;

-- ml de um decant pelo site_id ("atheeri|Decant 10 ml" → 10); 0 = não é decant
create or replace function public._decant_ml(p_site_id text) returns int
language sql immutable as $$
  select coalesce((regexp_match(coalesce(p_site_id, ''), '\|\s*decant\s+(\d+)\s*ml\s*$', 'i'))[1]::int, 0)
$$;

-- estoque de cada decant do perfume = quantos ainda rendem do frasco aberto
create or replace function public._decant_recalcular(p_perfume text) returns void
language plpgsql security definer set search_path = public as $$
declare v_ml numeric;
begin
  select ml_restante into v_ml from public.decant_frascos where perfume_id = p_perfume;
  if v_ml is null then return; end if;
  update public.produtos
     set estoque = floor(v_ml / public._decant_ml(site_id))::int
   where split_part(site_id, '|', 1) = p_perfume
     and public._decant_ml(site_id) > 0
     and estoque is distinct from floor(v_ml / public._decant_ml(site_id))::int;
end $$;
revoke all on function public._decant_recalcular(text) from public, anon, authenticated;

create or replace function public.tg_decant_frascos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._decant_recalcular(new.perfume_id);
  return null;
end $$;
drop trigger if exists t_decant_frascos on public.decant_frascos;
create trigger t_decant_frascos after insert or update of ml_restante on public.decant_frascos
for each row execute function public.tg_decant_frascos();

-- tira (p_sinal = -1) ou devolve (+1) os ml de um item de pedido que é decant
create or replace function public._mover_ml(p_item public.pedido_itens, p_sinal int) returns void
language plpgsql security definer set search_path = public as $$
declare v_sid text; v_ml int;
begin
  if p_item.produto_id is null then return; end if;
  select site_id into v_sid from public.produtos where id = p_item.produto_id;
  v_ml := public._decant_ml(v_sid);
  if v_ml = 0 then return; end if;
  update public.decant_frascos
     set ml_restante = greatest(ml_restante + p_sinal * v_ml * p_item.quantidade, 0),
         atualizado_em = now()
   where perfume_id = split_part(v_sid, '|', 1);
end $$;
revoke all on function public._mover_ml(public.pedido_itens, int) from public, anon, authenticated;

-- mesmas regras da baixa de estoque (site-pedidos.sql): só pedidos que contam como venda.
-- Nome "t_itens_ml" roda depois de "t_itens_estoque" (ordem alfabética), então o estoque
-- dos decants termina recalculado pelos ml.
create or replace function public.tg_itens_ml() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  select status into v_status from public.pedidos where id = coalesce(new.pedido_id, old.pedido_id);
  if public._conta_venda(v_status) then
    if tg_op = 'INSERT' then perform public._mover_ml(new, -1);
    else perform public._mover_ml(old, 1); end if;
  end if;
  return null;
end $$;
drop trigger if exists t_itens_ml on public.pedido_itens;
create trigger t_itens_ml after insert or delete on public.pedido_itens
for each row execute function public.tg_itens_ml();

create or replace function public.tg_pedido_ml() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.pedido_itens;
begin
  if public._conta_venda(old.status) and not public._conta_venda(new.status) then
    for i in select * from public.pedido_itens where pedido_id = new.id loop perform public._mover_ml(i, 1); end loop;
  elsif not public._conta_venda(old.status) and public._conta_venda(new.status) then
    for i in select * from public.pedido_itens where pedido_id = new.id loop perform public._mover_ml(i, -1); end loop;
  end if;
  return null;
end $$;
drop trigger if exists t_pedido_ml on public.pedidos;
create trigger t_pedido_ml after update of status on public.pedidos
for each row execute function public.tg_pedido_ml();

-- CRM > Decants > "Abrir frasco": soma os ml do frasco novo ao que sobrou.
-- p_frasco = produto do frasco lacrado (ex.: "atheeri|100 ml") para tirar 1 do estoque (opcional).
create or replace function public.decant_abrir_frasco(p_perfume text, p_ml numeric, p_frasco uuid default null)
returns public.decant_frascos
language plpgsql security definer set search_path = public as $$
declare r public.decant_frascos; v_est int;
begin
  if auth.uid() is null then raise exception 'faça login no CRM'; end if;
  if coalesce(p_ml, 0) <= 0 then raise exception 'informe os ml do frasco'; end if;
  if p_frasco is not null then
    select estoque into v_est from public.produtos where id = p_frasco for update;
    if v_est is not null then
      if v_est < 1 then raise exception 'sem frasco lacrado em estoque'; end if;
      update public.produtos set estoque = estoque - 1 where id = p_frasco;
    end if;
  end if;
  insert into public.decant_frascos as f (perfume_id, ml_restante, ml_frasco, frascos_abertos, aberto_em, atualizado_em)
  values (p_perfume, p_ml, p_ml, 1, now(), now())
  on conflict (perfume_id) do update
     set ml_restante = f.ml_restante + excluded.ml_restante,
         ml_frasco = excluded.ml_frasco,
         frascos_abertos = f.frascos_abertos + 1,
         aberto_em = now(), atualizado_em = now()
  returning * into r;
  return r;
end $$;
revoke all on function public.decant_abrir_frasco(text, numeric, uuid) from public, anon;
grant execute on function public.decant_abrir_frasco(text, numeric, uuid) to authenticated;

-- CRM > Decants > "Ajustar ml": grava os ml medidos no frasco
create or replace function public.decant_ajustar_ml(p_perfume text, p_ml numeric)
returns public.decant_frascos
language plpgsql security definer set search_path = public as $$
declare r public.decant_frascos;
begin
  if auth.uid() is null then raise exception 'faça login no CRM'; end if;
  insert into public.decant_frascos as f (perfume_id, ml_restante, atualizado_em)
  values (p_perfume, greatest(coalesce(p_ml, 0), 0), now())
  on conflict (perfume_id) do update set ml_restante = excluded.ml_restante, atualizado_em = now()
  returning * into r;
  return r;
end $$;
revoke all on function public.decant_ajustar_ml(text, numeric) from public, anon;
grant execute on function public.decant_ajustar_ml(text, numeric) to authenticated;

-- tempo real: o CRM atualiza a tela de Decants quando os ml mudam
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.decant_frascos; exception when duplicate_object then null; end;
  end if;
end $$;

-- =====================================================================
-- 4. LOJA ONLINE (index.html) LIGADA AO CRM
--    - o site lê preço, estoque, "no site" e ofertas daqui (loja_catalogo, público);
--    - o servidor da loja (api/ na Vercel) confere a sacola por aqui antes de cobrar;
--    - pagamento do Mercado Pago vira pedido no CRM (loja_registrar_pedido, com a chave do agente).
--      Status do pedido no CRM (valor no banco → nome na tela):
--        aguardando_pagamento → Aguardando pagamento (Pix/boleto em aberto; não baixa estoque)
--        novo                 → Pagamento aprovado   (conta como venda; baixa estoque e ml dos decants)
--        saiu_entrega         → Enviado
--        entregue             → Entregue
--        recusado             → Pagamento recusado   (não conta; Pix vencido também cai aqui)
--        cancelado            → Venda cancelada      (estorno/chargeback ou cancelada pela equipe; devolve o estoque)
-- =====================================================================
alter table public.produtos add column if not exists excluido boolean not null default false;
alter table public.pedidos add column if not exists pagamento_ref    text;
alter table public.pedidos add column if not exists pagamento_status text;
alter table public.pedidos add column if not exists cupom            text;   -- código do cupom usado (seção 5)
create unique index if not exists pedidos_pagamento_ref_key on public.pedidos (pagamento_ref) where pagamento_ref is not null;

alter table public.pedidos drop constraint if exists pedidos_status_check;
alter table public.pedidos add constraint pedidos_status_check
  check (status in ('novo','confirmado','em_preparo','saiu_entrega','entregue','cancelado','fora_horario','aguardando_pagamento','recusado'));

-- status que contam como venda e baixam estoque
create or replace function public._conta_venda(p_status text) returns boolean
language sql immutable as $$ select coalesce(p_status not in ('cancelado','fora_horario','aguardando_pagamento','recusado'), true) $$;

-- regra de frete da tabacaria (frete-gratis.sql), se tiver sido rodada: a loja manda o frete dela
drop trigger if exists t_pedidos_frete on public.pedidos;

-- Catálogo ao vivo para o site e para o servidor de pagamento (só dado de vitrine)
--   produtos: id = site_id ("khamrah|100 ml"), preco = preço normal, oferta = preço de oferta valendo agora (ou null)
create or replace function public.loja_catalogo() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'agora', now(),
    'produtos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.site_id, 'preco', p.preco, 'ativo', p.ativo, 'estoque', p.estoque, 'oferta', public._preco_oferta(p.site_id)))
      from public.produtos p where p.site_id is not null and not p.excluido), '[]'::jsonb),
    -- ofertas relâmpago no ar: o site mostra a faixa com o cronômetro até o fim e o selo -% nos produtos
    'ofertas', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'titulo', o.titulo, 'subtitulo', o.subtitulo, 'inicio', o.inicio, 'fim', o.fim,
          'itens', coalesce((select jsonb_agg(jsonb_build_object('id', i.site_id, 'preco', i.preco_oferta)) from public.oferta_itens i where i.oferta_id = o.id), '[]'::jsonb))
        order by o.fim)
      from public.ofertas o where o.ativo and now() >= o.inicio and now() < o.fim), '[]'::jsonb),
    -- próxima oferta agendada: o site recarrega sozinho na hora em que ela começa
    'proxima', (select min(o.inicio) from public.ofertas o where o.ativo and o.inicio > now()))
$$;
revoke all on function public.loja_catalogo() from public;
grant execute on function public.loja_catalogo() to anon, authenticated;

-- ATENÇÃO: a versão atual desta função (e da loja_cupom) está no checkout-aguardando.sql — rode-o depois deste arquivo.
-- Pedido pago no site → CRM. Chamado só pelo servidor da loja (precisa da chave do agente).
-- p_dados = {ref, pagamento_status, metodo, parcelas,
--            cliente:{nome, telefone, email}, entrega:{cep, rua, numero, complemento, bairro, cidade, uf},
--            itens:[{id, nome, marca, quantidade, preco}], desconto, frete, cupom, observacoes}
-- Pode ser chamado várias vezes para o mesmo pagamento (retorno do cliente + aviso do Mercado Pago):
-- a 1ª cria o pedido, as outras só atualizam o status do pagamento.
create or replace function public.loja_registrar_pedido(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ref text := nullif(trim(p_dados->>'ref'), '');
  v_pst text := lower(coalesce(nullif(p_dados->>'pagamento_status', ''), 'pending'));
  v_ok boolean; v_recusa boolean; v_estorno boolean; v_novo_st text; v_pid uuid; v_num int; v_st text; v_cli uuid; v_total numeric;
  v_tel text; v_end text; v_cid text; v_ent jsonb := coalesce(p_dados->'entrega', '{}'::jsonb); v_item jsonb; v_prod record;
begin
  perform public._agente_validar(p_chave);
  if v_ref is null then raise exception 'pagamento sem referência'; end if;
  v_ok      := v_pst in ('approved', 'authorized');
  v_recusa  := v_pst in ('rejected', 'cancelled');          -- não pagou (cartão recusado, Pix/boleto vencido)
  v_estorno := v_pst in ('refunded', 'charged_back');       -- pagou e o dinheiro voltou
  v_novo_st := case when v_ok then 'novo' when v_recusa then 'recusado' when v_estorno then 'cancelado' else 'aguardando_pagamento' end;
  perform pg_advisory_xact_lock(hashtext('loja_pedido:' || v_ref));

  -- já registrado: só acompanha o pagamento
  select id, numero into v_pid, v_num from public.pedidos where pagamento_ref = v_ref;
  if found then
    update public.pedidos set pagamento_status = v_pst,
           status = case
             when v_ok and status in ('aguardando_pagamento', 'recusado') then 'novo'
             when v_recusa and status = 'aguardando_pagamento' then 'recusado'
             when (v_estorno or v_recusa) and status in ('novo', 'confirmado', 'em_preparo', 'saiu_entrega', 'entregue') then 'cancelado'
             else status end
     where id = v_pid
     returning status, total into v_st, v_total;
    return jsonb_build_object('ok', true, 'pedido_id', v_pid, 'numero', v_num, 'status', v_st, 'total', v_total, 'novo', false);
  end if;

  if jsonb_typeof(p_dados->'itens') is distinct from 'array' or jsonb_array_length(p_dados->'itens') = 0 then
    raise exception 'pedido sem itens';
  end if;

  v_tel := public._fone(p_dados->'cliente'->>'telefone');
  if v_tel is null then v_tel := 'mp' || regexp_replace(v_ref, '\D', '', 'g'); end if;   -- sem telefone: ficha pelo nº do pagamento
  v_end := nullif(concat_ws(', ', nullif(v_ent->>'rua', ''), nullif(v_ent->>'numero', ''), nullif(v_ent->>'complemento', '')), '');
  v_cid := nullif(concat_ws(' - ', nullif(v_ent->>'cidade', ''), nullif(v_ent->>'uf', '')), '');

  insert into public.clientes as c (nome, telefone, email, endereco, bairro, cidade, origem)
  values (coalesce(nullif(trim(p_dados->'cliente'->>'nome'), ''), 'Cliente do site'), v_tel,
          nullif(trim(p_dados->'cliente'->>'email'), ''), v_end, nullif(v_ent->>'bairro', ''), v_cid, 'site')
  on conflict (telefone) do update set
    nome     = case when excluded.nome = 'Cliente do site' then c.nome else excluded.nome end,
    email    = coalesce(excluded.email, c.email),
    endereco = coalesce(excluded.endereco, c.endereco),
    bairro   = coalesce(excluded.bairro, c.bairro),
    cidade   = coalesce(excluded.cidade, c.cidade)
  returning id into v_cli;

  insert into public.pedidos (cliente_id, status, tipo_entrega, endereco_entrega, forma_pagamento, taxa_entrega, desconto,
                              observacoes, origem, pagamento_ref, pagamento_status, cupom)
  values (v_cli, v_novo_st, 'entrega',
          nullif(concat_ws(' · ', v_end, nullif(v_ent->>'bairro', ''), v_cid,
                 case when nullif(v_ent->>'cep', '') is not null then 'CEP ' || (v_ent->>'cep') end), ''),
          case lower(coalesce(p_dados->>'metodo', ''))
            when 'pix' then 'pix' when 'bank_transfer' then 'pix'
            when 'credit_card' then 'cartao_credito' when 'debit_card' then 'cartao_debito' else null end,
          greatest(coalesce(nullif(p_dados->>'frete', '')::numeric, 0), 0),
          greatest(coalesce(nullif(p_dados->>'desconto', '')::numeric, 0), 0),
          concat_ws(' · ', 'Mercado Pago #' || v_ref,
                 case when coalesce(nullif(p_dados->>'parcelas', '')::int, 1) > 1 then (p_dados->>'parcelas') || 'x no cartão' end,
                 case when nullif(p_dados->>'cupom', '') is not null then 'cupom ' || upper(p_dados->>'cupom') end,
                 nullif(p_dados->>'observacoes', '')),
          'site', v_ref, v_pst, nullif(upper(trim(coalesce(p_dados->>'cupom', ''))), ''))
  returning id, numero into v_pid, v_num;

  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    select id, nome, categoria into v_prod from public.produtos where site_id = v_item->>'id';
    insert into public.pedido_itens (pedido_id, produto_id, produto, categoria, quantidade, preco_unitario)
    values (v_pid, v_prod.id,
            coalesce(v_prod.nome, nullif(v_item->>'nome', ''), v_item->>'id'),
            coalesce(v_prod.categoria, nullif(v_item->>'marca', '')),
            greatest(coalesce(nullif(v_item->>'quantidade', '')::int, 1), 1),
            greatest(coalesce(nullif(v_item->>'preco', '')::numeric, 0), 0));
  end loop;

  select status, total into v_st, v_total from public.pedidos where id = v_pid;
  return jsonb_build_object('ok', true, 'pedido_id', v_pid, 'numero', v_num, 'status', v_st, 'total', v_total, 'novo', true);
end $$;
revoke all on function public.loja_registrar_pedido(text, jsonb) from public;
grant execute on function public.loja_registrar_pedido(text, jsonb) to anon, authenticated;

-- =====================================================================
-- 5. CUPONS DE DESCONTO (CRM > Cupons → sacola do site e cobrança no Mercado Pago)
--    percentual (com teto opcional) ou valor fixo, compra mínima, validade, limite de usos
--    e "1 uso por cliente" (pelo WhatsApp do checkout). O site e o servidor consultam
--    loja_cupom(); a lista de códigos NÃO é pública (ninguém lista os cupons pela API).
--    Uso = pedido com o cupom que não foi cancelado (Aguardando pagamento também conta,
--    para o limite não estourar com vários Pix em aberto).
-- =====================================================================
create table if not exists public.cupons (
  codigo          text primary key check (codigo ~ '^[A-Z0-9_-]{3,24}$'),
  tipo            text not null default 'percentual' check (tipo in ('percentual', 'fixo')),
  valor           numeric(10,2) not null check (valor > 0),
  minimo          numeric(10,2) not null default 0 check (minimo >= 0),     -- compra mínima (R$, já com a promoção)
  teto            numeric(10,2) not null default 0 check (teto >= 0),       -- desconto máximo do percentual (0 = sem teto)
  rotulo          text,                                                     -- texto curto que o cliente vê
  ativo           boolean not null default true,
  inicio          timestamptz,                                              -- vazio = já vale
  fim             timestamptz,                                              -- vazio = sem prazo
  limite_usos     integer check (limite_usos is null or limite_usos > 0),   -- vazio = sem limite
  um_por_cliente  boolean not null default false,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  constraint cupons_periodo check (fim is null or inicio is null or fim > inicio),
  constraint cupons_percentual check (tipo <> 'percentual' or valor <= 100)
);
alter table public.cupons enable row level security;
drop policy if exists "equipe cupons" on public.cupons;
create policy "equipe cupons" on public.cupons for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.cupons to authenticated;
revoke all on public.cupons from anon;

-- os cupons que estavam no código do site (api/_lib/cupons.js) entram já cadastrados
-- (DG) sem cupons pré-cadastrados: crie no CRM, aba Cupons

create index if not exists idx_pedidos_cupom on public.pedidos (cupom) where cupom is not null;

-- Regras do cupom valendo agora, para a sacola do site e para o servidor de pagamento.
--   {ok:true, codigo, tipo, valor, minimo, teto, rotulo} ou {ok:false, motivo}
--   p_telefone: confere "1 uso por cliente"; p_ignorar_limites: depois do pagamento (o próprio pedido já conta como uso)
create or replace function public.loja_cupom(p_codigo text, p_telefone text default null, p_ignorar_limites boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.cupons; v_cod text := upper(trim(coalesce(p_codigo, ''))); v_usos int; v_tel text := public._fone(p_telefone);
begin
  select * into c from public.cupons where codigo = v_cod;
  if not found or not c.ativo then return jsonb_build_object('ok', false, 'motivo', 'Cupom inválido ou expirado.'); end if;
  if not p_ignorar_limites then
    if c.inicio is not null and now() < c.inicio then return jsonb_build_object('ok', false, 'motivo', 'Este cupom ainda não começou a valer.'); end if;
    if c.fim is not null and now() >= c.fim then return jsonb_build_object('ok', false, 'motivo', 'Cupom inválido ou expirado.'); end if;
    if c.limite_usos is not null then
      select count(*) into v_usos from public.pedidos where cupom = v_cod and status <> 'cancelado';
      if v_usos >= c.limite_usos then return jsonb_build_object('ok', false, 'motivo', 'Este cupom já esgotou.'); end if;
    end if;
    if c.um_por_cliente and v_tel is not null and exists (
         select 1 from public.pedidos p join public.clientes cl on cl.id = p.cliente_id
          where p.cupom = v_cod and p.status <> 'cancelado' and cl.telefone = v_tel) then
      return jsonb_build_object('ok', false, 'motivo', 'Você já usou este cupom.');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'codigo', c.codigo, 'tipo', c.tipo, 'valor', c.valor, 'minimo', c.minimo,
                            'teto', c.teto, 'rotulo', coalesce(nullif(c.rotulo, ''), c.codigo));
end $$;
revoke all on function public.loja_cupom(text, text, boolean) from public;
grant execute on function public.loja_cupom(text, text, boolean) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.cupons; exception when duplicate_object then null; end;
  end if;
end $$;


-- #####################################################################
-- ### checkout-aguardando.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Pedido "Aguardando pagamento" assim que o cliente vai para o Mercado Pago
--  Rode DEPOIS do perfumaria.sql: Supabase > SQL Editor > New query > cole tudo > Run
--  (pode rodar mais de uma vez sem problema)
--
--  Como fica:
--    1. O cliente clica em pagar no site → api/create-preference.js cadastra o cliente e cria
--       o pedido como "Aguardando pagamento" (pagamento_status = 'checkout': foi para o
--       Mercado Pago e ainda não pagou nada). Não baixa estoque.
--    2. O Mercado Pago avisa (api/mp-webhook.js) e o cliente volta (api/confirm-order.js):
--       o MESMO pedido (pela referência PRIME-…) vira "Pagamento aprovado" (baixa o estoque),
--       segue aguardando (Pix/boleto em aberto) ou "Pagamento recusado".
--    3. Se o cliente voltar para a loja e abrir um checkout novo, o checkout anterior que não
--       foi pago (nenhuma tentativa de pagamento) é apagado: não fica pedido repetido.
-- =====================================================================

-- p_dados = {ref, pagamento_id, pagamento_status, metodo, parcelas,
--            cliente:{nome, telefone, email}, entrega:{cep, rua, numero, complemento, bairro, cidade, uf},
--            itens:[{id, nome, marca, quantidade, preco}], desconto, frete, cupom, observacoes}
--   ref           = referência do checkout (PRIME-…); nos pedidos antigos, o nº do pagamento
--   pagamento_id  = nº do pagamento no Mercado Pago (acha também os pedidos gravados antes desta versão)
--   pagamento_status: 'checkout' (foi para o Mercado Pago) ou o status do Mercado Pago
create or replace function public.loja_registrar_pedido(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ref text := nullif(trim(p_dados->>'ref'), '');
  v_mp  text := nullif(regexp_replace(coalesce(p_dados->>'pagamento_id', ''), '\D', '', 'g'), '');
  v_pst text := lower(coalesce(nullif(p_dados->>'pagamento_status', ''), 'pending'));
  v_checkout boolean; v_ok boolean; v_recusa boolean; v_estorno boolean; v_novo_st text;
  v_pid uuid; v_num int; v_st text; v_pst_atual text; v_obs text; v_cli uuid; v_total numeric; v_forma text;
  v_tel text; v_end text; v_cid text; v_ent jsonb := coalesce(p_dados->'entrega', '{}'::jsonb); v_item jsonb; v_prod record;
begin
  perform public._agente_validar(p_chave);
  if v_ref is null then v_ref := v_mp; end if;
  if v_ref is null then raise exception 'pagamento sem referência'; end if;
  v_checkout := v_pst = 'checkout';
  v_ok      := v_pst in ('approved', 'authorized');
  v_recusa  := v_pst in ('rejected', 'cancelled');          -- não pagou (cartão recusado, Pix/boleto vencido)
  v_estorno := v_pst in ('refunded', 'charged_back');       -- pagou e o dinheiro voltou
  v_novo_st := case when v_ok then 'novo' when v_recusa then 'recusado' when v_estorno then 'cancelado' else 'aguardando_pagamento' end;
  v_forma := case lower(coalesce(p_dados->>'metodo', ''))
               when 'pix' then 'pix' when 'bank_transfer' then 'pix'
               when 'credit_card' then 'cartao_credito' when 'debit_card' then 'cartao_debito' else null end;
  perform pg_advisory_xact_lock(hashtext('loja_pedido:' || v_ref));

  -- já registrado (pela referência do checkout ou pelo nº do pagamento): só acompanha o pagamento
  select id, numero, pagamento_status, observacoes into v_pid, v_num, v_pst_atual, v_obs
    from public.pedidos where pagamento_ref = v_ref or (v_mp is not null and pagamento_ref = v_mp)
   order by (pagamento_ref = v_ref) desc limit 1;
  if found then
    if v_checkout then   -- o mesmo checkout aberto de novo: nada muda
      select status, total into v_st, v_total from public.pedidos where id = v_pid;
      return jsonb_build_object('ok', true, 'pedido_id', v_pid, 'numero', v_num, 'status', v_st, 'total', v_total, 'novo', false);
    end if;
    -- várias tentativas no mesmo checkout (cartão recusado e depois Pix, por exemplo):
    -- uma tentativa recusada ou pendente nunca desfaz um pagamento já aprovado; só o estorno cancela.
    update public.pedidos set
           pagamento_status = case when v_pst_atual in ('approved', 'authorized') and not v_estorno then v_pst_atual else v_pst end,
           status = case
             when v_ok and status in ('aguardando_pagamento', 'recusado') then 'novo'
             when v_recusa and status = 'aguardando_pagamento' then 'recusado'
             when (v_pst in ('pending', 'in_process', 'authorized') and not v_ok) and status = 'recusado' then 'aguardando_pagamento'
             when v_estorno and status in ('novo', 'confirmado', 'em_preparo', 'saiu_entrega', 'entregue') then 'cancelado'
             else status end,
           forma_pagamento = case when v_forma is not null and (v_ok or v_pst_atual is null or v_pst_atual not in ('approved', 'authorized'))
                                  then v_forma else forma_pagamento end,
           observacoes = case when v_ok and v_mp is not null and position(v_mp in coalesce(observacoes, '')) = 0
                              then concat_ws(' · ', nullif(observacoes, ''), 'pagamento #' || v_mp ||
                                   case when coalesce(nullif(p_dados->>'parcelas', '')::int, 1) > 1 then ' em ' || (p_dados->>'parcelas') || 'x no cartão' else '' end)
                              else observacoes end
     where id = v_pid
     returning status, total into v_st, v_total;
    return jsonb_build_object('ok', true, 'pedido_id', v_pid, 'numero', v_num, 'status', v_st, 'total', v_total, 'novo', false);
  end if;

  if jsonb_typeof(p_dados->'itens') is distinct from 'array' or jsonb_array_length(p_dados->'itens') = 0 then
    raise exception 'pedido sem itens';
  end if;

  v_tel := public._fone(p_dados->'cliente'->>'telefone');
  if v_tel is null then    -- sem telefone: ficha pelo nº do pagamento (ou da referência)
    v_tel := 'mp' || coalesce(v_mp, nullif(regexp_replace(v_ref, '\W', '', 'g'), ''), md5(v_ref));
  end if;
  v_end := nullif(concat_ws(', ', nullif(v_ent->>'rua', ''), nullif(v_ent->>'numero', ''), nullif(v_ent->>'complemento', '')), '');
  v_cid := nullif(concat_ws(' - ', nullif(v_ent->>'cidade', ''), nullif(v_ent->>'uf', '')), '');

  insert into public.clientes as c (nome, telefone, email, endereco, bairro, cidade, origem)
  values (coalesce(nullif(trim(p_dados->'cliente'->>'nome'), ''), 'Cliente do site'), v_tel,
          nullif(trim(p_dados->'cliente'->>'email'), ''), v_end, nullif(v_ent->>'bairro', ''), v_cid, 'site')
  on conflict (telefone) do update set
    nome     = case when excluded.nome = 'Cliente do site' then c.nome else excluded.nome end,
    email    = coalesce(excluded.email, c.email),
    endereco = coalesce(excluded.endereco, c.endereco),
    bairro   = coalesce(excluded.bairro, c.bairro),
    cidade   = coalesce(excluded.cidade, c.cidade)
  returning id into v_cli;

  -- checkout novo do mesmo cliente: o anterior que nem chegou a ter tentativa de pagamento sai
  if v_checkout then
    delete from public.pedidos
     where cliente_id = v_cli and origem = 'site' and status = 'aguardando_pagamento' and pagamento_status = 'checkout';
  end if;

  insert into public.pedidos (cliente_id, status, tipo_entrega, endereco_entrega, forma_pagamento, taxa_entrega, desconto,
                              observacoes, origem, pagamento_ref, pagamento_status, cupom)
  values (v_cli, v_novo_st, 'entrega',
          nullif(concat_ws(' · ', v_end, nullif(v_ent->>'bairro', ''), v_cid,
                 case when nullif(v_ent->>'cep', '') is not null then 'CEP ' || (v_ent->>'cep') end), ''),
          v_forma,
          greatest(coalesce(nullif(p_dados->>'frete', '')::numeric, 0), 0),
          greatest(coalesce(nullif(p_dados->>'desconto', '')::numeric, 0), 0),
          concat_ws(' · ', 'Mercado Pago ' || v_ref,
                 case when v_mp is not null and v_mp <> v_ref then 'pagamento #' || v_mp end,
                 case when coalesce(nullif(p_dados->>'parcelas', '')::int, 1) > 1 then (p_dados->>'parcelas') || 'x no cartão' end,
                 case when nullif(p_dados->>'cupom', '') is not null then 'cupom ' || upper(p_dados->>'cupom') end,
                 nullif(p_dados->>'observacoes', '')),
          'site', v_ref, v_pst, nullif(upper(trim(coalesce(p_dados->>'cupom', ''))), ''))
  returning id, numero into v_pid, v_num;

  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    select id, nome, categoria into v_prod from public.produtos where site_id = v_item->>'id';
    insert into public.pedido_itens (pedido_id, produto_id, produto, categoria, quantidade, preco_unitario)
    values (v_pid, v_prod.id,
            coalesce(v_prod.nome, nullif(v_item->>'nome', ''), v_item->>'id'),
            coalesce(v_prod.categoria, nullif(v_item->>'marca', '')),
            greatest(coalesce(nullif(v_item->>'quantidade', '')::int, 1), 1),
            greatest(coalesce(nullif(v_item->>'preco', '')::numeric, 0), 0));
  end loop;

  select status, total into v_st, v_total from public.pedidos where id = v_pid;
  return jsonb_build_object('ok', true, 'pedido_id', v_pid, 'numero', v_num, 'status', v_st, 'total', v_total, 'novo', true);
end $$;
revoke all on function public.loja_registrar_pedido(text, jsonb) from public;
grant execute on function public.loja_registrar_pedido(text, jsonb) to anon, authenticated;

-- Cupom: checkout aberto e não pago (pagamento_status = 'checkout') não gasta o cupom,
-- senão quem desiste no Mercado Pago e volta depois ouviria "Você já usou este cupom".
create or replace function public.loja_cupom(p_codigo text, p_telefone text default null, p_ignorar_limites boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.cupons; v_cod text := upper(trim(coalesce(p_codigo, ''))); v_usos int; v_tel text := public._fone(p_telefone);
begin
  select * into c from public.cupons where codigo = v_cod;
  if not found or not c.ativo then return jsonb_build_object('ok', false, 'motivo', 'Cupom inválido ou expirado.'); end if;
  if not p_ignorar_limites then
    if c.inicio is not null and now() < c.inicio then return jsonb_build_object('ok', false, 'motivo', 'Este cupom ainda não começou a valer.'); end if;
    if c.fim is not null and now() >= c.fim then return jsonb_build_object('ok', false, 'motivo', 'Cupom inválido ou expirado.'); end if;
    if c.limite_usos is not null then
      select count(*) into v_usos from public.pedidos
       where cupom = v_cod and status <> 'cancelado' and coalesce(pagamento_status, '') <> 'checkout';
      if v_usos >= c.limite_usos then return jsonb_build_object('ok', false, 'motivo', 'Este cupom já esgotou.'); end if;
    end if;
    if c.um_por_cliente and v_tel is not null and exists (
         select 1 from public.pedidos p join public.clientes cl on cl.id = p.cliente_id
          where p.cupom = v_cod and p.status <> 'cancelado' and coalesce(p.pagamento_status, '') <> 'checkout' and cl.telefone = v_tel) then
      return jsonb_build_object('ok', false, 'motivo', 'Você já usou este cupom.');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'codigo', c.codigo, 'tipo', c.tipo, 'valor', c.valor, 'minimo', c.minimo,
                            'teto', c.teto, 'rotulo', coalesce(nullif(c.rotulo, ''), c.codigo));
end $$;
revoke all on function public.loja_cupom(text, text, boolean) from public;
grant execute on function public.loja_cupom(text, text, boolean) to anon, authenticated;


-- #####################################################################
-- ### oferta-tolerancia.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Oferta relâmpago: tolerância de 2 minutos depois do fim.
--
--  Se o cliente montou o carrinho com o preço da oferta e o pedido chega ao banco logo
--  depois que ela acabou (ex.: clicou em "Enviar" nos últimos segundos), o pedido ainda sai
--  com o preço da oferta, que é o que ele viu na tela. Vale só por 2 minutos depois do fim
--  e só para o item que o site mandou com o preço da oferta (quem viu o preço normal paga
--  o normal). Depois disso, preço normal.
--  Rode DEPOIS do site-pedidos.sql e do kit-mensal.sql (Supabase > SQL Editor > Run).
--  Pode rodar mais de uma vez.
-- =====================================================================

-- preço de oferta para um item do pedido: a oferta no ar ou, até 2 minutos depois do fim,
-- a oferta cujo preço o cliente viu (p_visto = preço que o site mandou no item)
create or replace function public._preco_oferta(p_site_id text, p_visto numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select min(i.preco_oferta)
    from public.oferta_itens i join public.ofertas o on o.id = i.oferta_id
   where i.site_id = p_site_id and o.ativo and now() >= o.inicio
     and (now() < o.fim
          or (now() < o.fim + interval '2 minutes' and p_visto is not null and p_visto <= i.preco_oferta))
$$;
revoke all on function public._preco_oferta(text, numeric) from public, anon, authenticated;

-- Item do pedido do site → produto do catálogo (mesma função do kit-mensal.sql, agora com a tolerância)
create or replace function public._site_item(p_item jsonb)
returns table (id uuid, site_id text, nome text, categoria text, preco numeric, componentes jsonb)
language plpgsql stable security definer set search_path = public as $$
declare k public.kit_meses; c public.kit_config;
begin
  if p_item->>'id' = 'kit-mensal' then
    select * into c from public.kit_config where kit_config.id = 1;
    k := public._kit_vigente();
    if c.id is null or not c.ativo or k.mes is null then raise exception 'o Kit Prime do Mês não está disponível agora'; end if;
    return query
      select null::uuid, null::text,
             'Kit Prime do Mês ' || to_char(public._kit_mes_atual(), 'MM/YYYY') || ' (' ||
               concat_ws(' + ', (select x.nome from public.produtos x where x.site_id = k.seda),
                                (select x.nome from public.produtos x where x.site_id = k.piteira),
                                (select x.nome from public.produtos x where x.site_id = k.isqueiro) || ' personalizado') || ')',
             'Kit do Mês'::text, c.preco, jsonb_build_object(k.seda, 1, k.piteira, 1, k.isqueiro, 1);
    return;
  end if;
  return query
    select p.id, p.site_id, p.nome, p.categoria,
           coalesce(public._preco_oferta(p.site_id, nullif(p_item->>'preco_unitario', '')::numeric), p.preco),
           p.componentes
      from public.produtos p
     where p.ativo and (p.site_id = p_item->>'id' or lower(p.nome) = lower(trim(p_item->>'produto')))
     order by (p.site_id = p_item->>'id') desc nulls last
     limit 1;
  if not found then
    return query select null::uuid, null::text, null::text, null::text, null::numeric, null::jsonb;
  end if;
end $$;
revoke all on function public._site_item(jsonb) from public, anon, authenticated;


-- #####################################################################
-- ### atendimento.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Atendimento: qual funcionário aceitou o pedido ("visto") e está cuidando dele
--  Rode DEPOIS do schema.sql e do site-pedidos.sql:
--  Supabase > SQL Editor > New query > cole tudo > Run (pode rodar mais de uma vez)
-- =====================================================================

-- 1. Funcionários = os logins do CRM (Authentication > Users), com um nome para aparecer nos pedidos.
--    O CRM não consegue ler auth.users, por isso o nome fica nesta tabela.
create table if not exists public.funcionarios (
  id        uuid primary key references auth.users(id) on delete cascade,
  nome      text not null,
  email     text,
  criado_em timestamptz not null default now()
);
alter table public.funcionarios enable row level security;
drop policy if exists equipe_le on public.funcionarios;
create policy equipe_le on public.funcionarios for select to authenticated using (true);
-- cada um só muda o próprio nome (pela função funcionario_definir_nome)

-- nome inicial: o "name" do cadastro, senão a parte do e-mail antes do @ (ex.: pedro@… → Pedro)
create or replace function public._nome_inicial(p_email text, p_meta jsonb) returns text
language sql immutable as $$
  select coalesce(nullif(trim(p_meta->>'name'), ''), nullif(trim(p_meta->>'nome'), ''),
                  initcap(split_part(coalesce(p_email, 'Funcionário'), '@', 1)))
$$;

-- os usuários que já existem (os 2 de hoje) viram funcionários
insert into public.funcionarios (id, nome, email)
select u.id, public._nome_inicial(u.email, u.raw_user_meta_data), u.email from auth.users u
on conflict (id) do update set email = excluded.email;

-- login novo criado depois também vira funcionário automaticamente
create or replace function public._novo_funcionario() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.funcionarios (id, nome, email)
  values (new.id, public._nome_inicial(new.email, new.raw_user_meta_data), new.email)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists trg_novo_funcionario on auth.users;
create trigger trg_novo_funcionario after insert on auth.users
  for each row execute function public._novo_funcionario();

-- trocar o próprio nome (no CRM: clicar no nome, embaixo do menu)
create or replace function public.funcionario_definir_nome(p_nome text) returns public.funcionarios
language plpgsql security definer set search_path = public as $$
declare r public.funcionarios;
begin
  if auth.uid() is null then raise exception 'Faça login no CRM'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Digite um nome'; end if;
  insert into public.funcionarios (id, nome, email)
  values (auth.uid(), trim(p_nome), (select email from auth.users where id = auth.uid()))
  on conflict (id) do update set nome = trim(p_nome)
  returning * into r;
  return r;
end $$;

-- 2. Responsável pelo pedido
alter table public.pedidos add column if not exists aceito_por uuid references public.funcionarios(id) on delete set null;
alter table public.pedidos add column if not exists aceito_em  timestamptz;
create index if not exists pedidos_aceito_por_idx on public.pedidos (aceito_por);

-- Quem tira o pedido de "Novo" (ex.: muda para "Saiu p/ entrega") sem ter aceitado antes
-- vira o responsável automaticamente, para nenhum pedido andar sem dono.
create or replace function public._pedido_auto_aceite() returns trigger
language plpgsql as $$
begin
  if new.aceito_por is null and auth.uid() is not null
     and new.status is distinct from old.status
     and new.status not in ('novo', 'fora_horario', 'cancelado')
     and exists (select 1 from public.funcionarios where id = auth.uid()) then
    new.aceito_por := auth.uid();
    new.aceito_em  := now();
  end if;
  return new;
end $$;
drop trigger if exists trg_pedido_auto_aceite on public.pedidos;
create trigger trg_pedido_auto_aceite before update on public.pedidos
  for each row execute function public._pedido_auto_aceite();

-- 3. Aceitar / assumir / liberar um pedido
--    Aceitar só funciona se ninguém aceitou ainda (dois funcionários clicando juntos: só o
--    primeiro fica). Para pegar um pedido que já é de outro, use p_assumir = true.
create or replace function public.pedido_aceitar(p_id uuid, p_assumir boolean default false)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare r public.pedidos; dono text;
begin
  if auth.uid() is null then raise exception 'Faça login no CRM'; end if;
  if not exists (select 1 from public.funcionarios where id = auth.uid()) then
    insert into public.funcionarios (id, nome, email)
    select u.id, public._nome_inicial(u.email, u.raw_user_meta_data), u.email from auth.users u where u.id = auth.uid()
    on conflict (id) do nothing;
  end if;

  update public.pedidos set aceito_por = auth.uid(), aceito_em = now()
   where id = p_id and (aceito_por is null or p_assumir)
  returning * into r;

  if r.id is null then
    select f.nome into dono from public.pedidos p join public.funcionarios f on f.id = p.aceito_por where p.id = p_id;
    if dono is null then raise exception 'Pedido não encontrado'; end if;
    raise exception 'Este pedido já foi aceito por %', dono;
  end if;
  return r;
end $$;

-- devolver o pedido para a fila (só quem é o responsável)
create or replace function public.pedido_liberar(p_id uuid) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare r public.pedidos;
begin
  if auth.uid() is null then raise exception 'Faça login no CRM'; end if;
  update public.pedidos set aceito_por = null, aceito_em = null
   where id = p_id and aceito_por = auth.uid()
  returning * into r;
  if r.id is null then raise exception 'Só quem aceitou o pedido pode devolver para a fila'; end if;
  return r;
end $$;

revoke all on function public.pedido_aceitar(uuid, boolean), public.pedido_liberar(uuid), public.funcionario_definir_nome(text) from public, anon;
grant execute on function public.pedido_aceitar(uuid, boolean), public.pedido_liberar(uuid), public.funcionario_definir_nome(text) to authenticated;

-- confira: os funcionários e o nome que vai aparecer nos pedidos
select nome, email from public.funcionarios order by criado_em;


-- #####################################################################
-- ### agendamento.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Entrega agendada: com a loja fechada, o cliente escolhe no site a faixa de horário (só para o
--  MESMO DIA, dentro do horário da Prime) e só então o pedido é gravado no CRM.
--  Rode DEPOIS do site-pedidos.sql:
--  Supabase > SQL Editor > New query > cole tudo > Run (pode rodar mais de uma vez)
-- =====================================================================

-- 1. Quando o cliente quer receber (início da faixa de 1 hora, ex.: sexta 20:00 = "20h às 21h")
alter table public.pedidos add column if not exists agendado_para timestamptz;
create index if not exists pedidos_agendado_para_idx on public.pedidos (agendado_para) where agendado_para is not null;

-- 2. O horário escolhido está dentro do funcionamento? (quarta a domingo, 19h à 01h, Brasília;
--    a noite de domingo vai até segunda 01h). Faixas de hora cheia: 19h, 20h … 00h.
create or replace function public._horario_entrega_valido(t timestamptz) returns boolean
language sql immutable as $$
  select extract(minute from h) = 0 and extract(second from h) = 0
     and ((extract(isodow from h) in (3,4,5,6,7) and extract(hour from h) between 19 and 23)
       or (extract(isodow from h) in (4,5,6,7,1) and extract(hour from h) = 0))
    from (select t at time zone 'America/Sao_Paulo' as h) x
$$;

-- 3. Pedido agendado pelo site: valida o horário, grava o pedido (a mesma função do pedido
--    normal, com estoque, cliente e anti-spam) e guarda o agendamento.
--    Com a loja fechada o pedido entra como "Fora do horário" (não baixa estoque); a equipe muda
--    para "Novo" quando for atender. Se para o servidor a loja estiver aberta, vira pedido normal.
create or replace function public.site_agendar_pedido(p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quando timestamptz;
  r jsonb;
begin
  begin
    v_quando := nullif(p_dados->>'agendado_para', '')::timestamptz;
  exception when others then
    raise exception 'escolha um horário de entrega válido';
  end;
  -- só para o MESMO DIA: a noite de funcionamento escolhida tem de ser a de hoje (Brasília).
  -- A faixa das 00h é da madrugada seguinte, por isso "menos 1 hora" antes de pegar a data.
  if v_quando is null or v_quando <= now()
     or not public._horario_entrega_valido(v_quando)
     or ((v_quando at time zone 'America/Sao_Paulo') - interval '1 hour')::date
        <> (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'escolha um horário de entrega válido';
  end if;

  r := public.site_registrar_pedido(p_dados);

  if coalesce((r->>'fora_horario')::boolean, false) then
    update public.pedidos
       set agendado_para = v_quando,
           observacoes = concat_ws(' · ',
             'Entrega agendada: ' || to_char(v_quando at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24"h"'),
             observacoes)
     where numero = (r->>'numero')::int;
    r := r || jsonb_build_object('agendado_para', v_quando);
  end if;
  return r;
end $$;

revoke all on function public.site_agendar_pedido(jsonb) from public;
grant execute on function public.site_agendar_pedido(jsonb) to anon, authenticated;


-- #####################################################################
-- ### margem.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · MARGEM DE LUCRO (aba "Margem de lucro" do CRM)
--  Rode DEPOIS do schema.sql e do site-pedidos.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo: não apaga nada e não sobrescreve custos já editados no CRM.
--
--  O custo fica numa tabela SEPARADA de produtos de propósito: a tabela produtos é
--  pública (vitrine do site, policy vitrine_publica), então qualquer coluna nela
--  poderia ser lida por visitantes. produto_custos só é visível para a equipe logada.
-- =====================================================================

create table if not exists public.produto_custos (
  produto_id    uuid primary key references public.produtos(id) on delete cascade,
  custo         numeric(10,2) check (custo >= 0),                       -- custo unitário (vazio = não informado)
  frete         numeric(10,2) not null default 0 check (frete >= 0),
  taxa_pct      numeric(6,2)  not null default 0 check (taxa_pct >= 0),  -- impostos/taxas (%) sobre custo + frete
  fornecedor    text,                                                   -- nome ou link
  atualizado_em timestamptz not null default now()
);

drop trigger if exists t_custos_upd on public.produto_custos;
create trigger t_custos_upd before update on public.produto_custos
for each row execute function public.tg_atualizado_em();

alter table public.produto_custos enable row level security;
drop policy if exists equipe_total on public.produto_custos;
create policy equipe_total on public.produto_custos for all to authenticated using (true) with check (true);
revoke all on public.produto_custos from anon;
grant select, insert, update, delete on public.produto_custos to authenticated;

-- ---------------------------------------------------------------------
-- Custos da planilha "Prime Perfumes - Por Secoes" para os produtos que já estão no site
-- (os produtos do site entram no CRM sozinhos ao fazer login; se algum ainda não existir,
--  abra o CRM uma vez e rode este arquivo de novo)
-- ---------------------------------------------------------------------
insert into public.produto_custos (produto_id, custo, fornecedor)
select p.id, v.custo, v.fornecedor
  from (values
    ('seda-king',             0.90::numeric, null::text),
    ('seda-elements',         3.96, null),
    ('piteira-squadafum',     2.75, null),
    ('piteira-cremaria',      1.61, null),
    ('piteira-tonabe',        3.20, null),
    ('yanking-un',            0.90, null),
    ('porto-faria-un',        1.05, null),
    ('isqueiro-max',          0.84, null),
    ('bic',                   4.50, 'https://fumotopiadistribuidora.com.br/produtos/isqueiro-bic-grande-cartela/'),
    ('clipper-caveira',       3.68, null),
    ('dichavador-amsterdam', 27.90, null),
    ('dichavador-gold',      35.00, null),   -- caixa c/6 por R$ 210,00 (lista de compras da planilha)
    ('dichavador-cubo-magico',27.27, null),
    ('cinzeiro-neon',        19.00, null),   -- "Cinzeiro" da planilha
    ('dichavador-bem-bolado', 8.41, 'https://fumotopiadistribuidora.com.br/produtos/display-c-7-triturador-bem-bolado-pequeno-4cm-policarbonato-preto-11ngk/'),
    ('vinho-merlot',         21.67, null)
  ) v(site_id, custo, fornecedor)
  join public.produtos p on p.site_id = v.site_id
on conflict (produto_id) do nothing;

-- Produtos da planilha que não estão no site: entram só no CRM, INATIVOS
-- (não aparecem no site nem para o agente até alguém ativar em Produtos)
-- (DG) sem planilha de exemplo: os custos são preenchidos no CRM, aba Margem de lucro


-- a API do Supabase passa a enxergar a tabela nova na hora (sem isso o CRM pode
-- mostrar "Could not find the table 'public.produto_custos' in the schema cache")
-- Produto excluído no CRM (Margem de lucro → Excluir): sai do CRM e do site (fica inativo),
-- mas continua no banco para o histórico dos pedidos e não volta na sincronização com o produtos.js
alter table public.produtos add column if not exists excluido boolean not null default false;

notify pgrst, 'reload schema';


-- #####################################################################
-- ### custo-historico.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CUSTO CONGELADO NO PEDIDO
--  Rode DEPOIS do margem.sql e do site-pedidos.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo sem problema.
--
--  Cada item de pedido passa a guardar o custo unitário do momento da venda
--  (custo + frete + impostos da aba Margem de lucro). Assim, mudar custo, frete,
--  imposto ou preço de um produto vale só para os PRÓXIMOS pedidos:
--    - faturamento: já usa o total gravado em cada pedido (preço da época);
--    - lucro: passa a usar o custo gravado em cada item (custo da época).
-- =====================================================================

alter table public.pedido_itens add column if not exists custo_unitario numeric(10,2);  -- null = sem custo cadastrado

-- custo atual de 1 unidade: produto simples ou combo/kit (soma dos componentes)
create or replace function public._custo_atual(p_produto uuid, p_comp jsonb) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v_comp jsonb; k text; v text; t numeric := 0; u numeric;
begin
  v_comp := coalesce(p_comp, (select componentes from public.produtos where id = p_produto));
  if v_comp is not null and jsonb_typeof(v_comp) = 'object' then
    for k, v in select * from jsonb_each_text(v_comp) loop
      select (c.custo + c.frete) * (1 + c.taxa_pct / 100) into u
        from public.produtos p join public.produto_custos c on c.produto_id = p.id
       where p.site_id = k and c.custo is not null
       limit 1;
      if u is null then return null; end if;          -- falta custo de algum item de dentro
      t := t + u * v::numeric;
    end loop;
    return round(t, 2);
  end if;
  select (c.custo + c.frete) * (1 + c.taxa_pct / 100) into u
    from public.produto_custos c where c.produto_id = p_produto and c.custo is not null;
  return round(u, 2);
end $$;
revoke all on function public._custo_atual(uuid, jsonb) from public, anon, authenticated;

-- todo item novo (site, agente ou CRM) grava o custo daquele momento
create or replace function public.tg_item_custo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.custo_unitario is null then
    new.custo_unitario := public._custo_atual(new.produto_id, new.componentes);
  end if;
  return new;
end $$;

drop trigger if exists t_itens_custo on public.pedido_itens;
create trigger t_itens_custo before insert on public.pedido_itens
for each row execute function public.tg_item_custo();

-- pedidos que já existem: congela com o custo cadastrado HOJE
-- (é o melhor dado disponível; daqui para frente cada venda guarda o seu)
update public.pedido_itens
   set custo_unitario = public._custo_atual(produto_id, componentes)
 where custo_unitario is null;

notify pgrst, 'reload schema';


-- #####################################################################
-- ### mensagens-prontas.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · MENSAGENS PRONTAS (aba "Mensagens prontas" do CRM)
--  Rode DEPOIS do schema.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo: não apaga nada.
--
--  Guarda os textos editados e criados no CRM. Os textos padrão ficam no
--  index.html; uma linha aqui com o mesmo id (ola, confirmado, saiu, retirada,
--  entregue, avaliar, pagamento) substitui o padrão, e ativo = false esconde.
--  No texto, {nome}, {pedido}, {itens}, {valores}... viram os dados do pedido.
-- =====================================================================

create table if not exists public.mensagens_prontas (
  id            text primary key,
  titulo        text not null,
  texto         text not null,
  uso           text not null default 'sempre' check (uso in ('sempre', 'pedido', 'sem_pedido')),
  entrega       text not null default 'todas'  check (entrega in ('todas', 'entrega', 'retirada')),
  status        text,                                   -- etapa que o CRM oferece mudar junto (ex.: saiu_entrega)
  ordem         int  not null default 0,
  ativo         boolean not null default true,
  atualizado_em timestamptz not null default now()
);

drop trigger if exists t_msgs_upd on public.mensagens_prontas;
create trigger t_msgs_upd before update on public.mensagens_prontas
for each row execute function public.tg_atualizado_em();

alter table public.mensagens_prontas enable row level security;
drop policy if exists equipe_total on public.mensagens_prontas;
create policy equipe_total on public.mensagens_prontas for all to authenticated using (true) with check (true);
revoke all on public.mensagens_prontas from anon;
grant select, insert, update, delete on public.mensagens_prontas to authenticated;


-- #####################################################################
-- ### compras.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · COMPRAS DO MÊS (seção "Compras do mês" do CRM)
--  Rode DEPOIS do schema.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo: não apaga nada.
--
--  Lista de compras da loja por mês: o que comprar (ou o que já foi comprado),
--  de qual fornecedor, quantidade e valor. Marcar "comprado" guarda a data.
--  Só a equipe logada vê e edita (o site e os visitantes não enxergam).
-- =====================================================================

create table if not exists public.compras (
  id            uuid primary key default gen_random_uuid(),
  mes           date not null check (extract(day from mes) = 1),          -- 1º dia do mês da compra
  produto_id    uuid references public.produtos(id) on delete set null,   -- opcional (item do catálogo)
  item          text not null check (length(trim(item)) > 0),
  fornecedor    text,
  quantidade    numeric(12,2) not null default 1 check (quantidade > 0),
  valor_unit    numeric(12,2) not null default 0 check (valor_unit >= 0),
  status        text not null default 'a_comprar' check (status in ('a_comprar', 'comprado')),
  obs           text,
  criado_por    text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  comprado_em   timestamptz                                               -- preenchido quando vira "comprado"
);

create index if not exists compras_mes_idx on public.compras (mes, status);

drop trigger if exists t_compras_upd on public.compras;
create trigger t_compras_upd before update on public.compras
for each row execute function public.tg_atualizado_em();

-- data da compra automática
create or replace function public.tg_compra_comprada() returns trigger
language plpgsql as $$
begin
  if new.status = 'comprado' and (tg_op = 'INSERT' or old.status is distinct from 'comprado') then
    new.comprado_em := now();
  elsif new.status <> 'comprado' then
    new.comprado_em := null;
  end if;
  return new;
end $$;

drop trigger if exists t_compras_comprada on public.compras;
create trigger t_compras_comprada before insert or update on public.compras
for each row execute function public.tg_compra_comprada();

alter table public.compras enable row level security;
drop policy if exists equipe_total on public.compras;
create policy equipe_total on public.compras for all to authenticated using (true) with check (true);
revoke all on public.compras from anon;
grant select, insert, update, delete on public.compras to authenticated;

-- tempo real: item adicionado/marcado por um aparece na hora para os outros
do $$ begin
  alter publication supabase_realtime add table public.compras;
exception when duplicate_object then null; when undefined_object then null;
end $$;

notify pgrst, 'reload schema';


-- #####################################################################
-- ### loja-manual.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · ABRIR / FECHAR A LOJA PELO CRM (fora do horário normal)
--  Rode DEPOIS do site-pedidos.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo: não apaga nada.
--
--  Horário normal: quarta a domingo, 19h às 01h (Brasília).
--  No CRM, o botão da loja (menu lateral) permite:
--    · Abrir agora  → o site aceita pedidos na hora até o horário escolhido;
--    · Fechar agora → o site para de aceitar pedidos na hora até o horário escolhido;
--    · Voltar ao horário normal.
--  Passado o horário escolhido, vale de novo o horário normal sozinho.
--  O site lê esta tabela (só modo e até quando) e atualiza na hora.
-- =====================================================================

create table if not exists public.loja_estado (
  id            int primary key default 1 check (id = 1),         -- uma linha só
  modo          text not null check (modo in ('aberta', 'fechada')),
  ate           timestamptz not null,                             -- até quando vale; depois volta ao horário normal
  atualizado_em timestamptz not null default now()
);

alter table public.loja_estado enable row level security;
drop policy if exists equipe_total on public.loja_estado;
create policy equipe_total on public.loja_estado for all to authenticated using (true) with check (true);
drop policy if exists site_le on public.loja_estado;
create policy site_le on public.loja_estado for select to anon using (true);
grant select on public.loja_estado to anon;
grant select, insert, update, delete on public.loja_estado to authenticated;

-- tempo real: abriu/fechou no CRM, o site muda na hora
do $$ begin
  alter publication supabase_realtime add table public.loja_estado;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- loja aberta agora? (usada ao gravar o pedido do site: fechada → pedido "fora do horário")
-- 1º o que foi escolhido no CRM (enquanto valer); senão o horário normal.
-- isodow: 1 = segunda … 7 = domingo; a noite de domingo vai até segunda 01h.
create or replace function public.loja_aberta() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select e.modo = 'aberta' from public.loja_estado e where e.id = 1 and e.ate > now()),
    (select (extract(isodow from h) in (3,4,5,6,7) and extract(hour from h) >= 19)
         or (extract(isodow from h) in (4,5,6,7,1) and extract(hour from h) < 1)
       from (select now() at time zone 'America/Sao_Paulo' as h) t)
  )
$$;

notify pgrst, 'reload schema';


-- #####################################################################
-- ### whatsapp.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  WhatsApp Business (API oficial da Meta) dentro do CRM: conversas e mensagens
--  Rode DEPOIS do schema.sql: Supabase > SQL Editor > New query > cole tudo > Run
--  (pode rodar mais de uma vez sem problema)
-- =====================================================================

create table if not exists public.wa_conversas (
  id                 uuid primary key default gen_random_uuid(),
  telefone           text not null unique,              -- wa_id do contato, só dígitos (ex: 5531999998888)
  nome               text,                              -- nome do perfil no WhatsApp
  cliente_id         uuid references public.clientes(id) on delete set null,
  ultima_msg         text,
  ultima_msg_em      timestamptz,
  ultima_entrada_em  timestamptz,                       -- última msg DO cliente (janela de 24 h da Meta)
  nao_lidas          integer not null default 0,
  bot_pausado        boolean not null default false,    -- true = atendente humano assumiu (não repassa ao agente/n8n)
  criado_em          timestamptz not null default now()
);

create table if not exists public.wa_mensagens (
  id             uuid primary key default gen_random_uuid(),
  conversa_id    uuid not null references public.wa_conversas(id) on delete cascade,
  wa_message_id  text unique,
  direcao        text not null check (direcao in ('entrada','saida')),
  tipo           text not null default 'text',          -- text, image, audio, document, template, ...
  texto          text,
  status         text not null default 'recebida'
                 check (status in ('recebida','enviando','enviada','entregue','lida','falhou')),
  erro           text,
  enviado_por    uuid,                                   -- usuário do CRM que respondeu
  criado_em      timestamptz not null default now()
);

create index if not exists idx_wa_conv_ultima on public.wa_conversas(ultima_msg_em desc);
create index if not exists idx_wa_msg_conv    on public.wa_mensagens(conversa_id, criado_em);

-- Segurança: só a equipe logada lê/responde. O webhook grava com a service role (Edge Function).
alter table public.wa_conversas enable row level security;
alter table public.wa_mensagens enable row level security;
drop policy if exists equipe_total on public.wa_conversas;
drop policy if exists equipe_total on public.wa_mensagens;
create policy equipe_total on public.wa_conversas for all to authenticated using (true) with check (true);
create policy equipe_total on public.wa_mensagens for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.wa_conversas, public.wa_mensagens to authenticated;

-- Liga a conversa ao cliente do CRM pelo telefone.
-- No Brasil o WhatsApp às vezes entrega o número sem o 9 (553199998888): testa as duas formas.
create or replace function public.wa_cliente_por_telefone(p_tel text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.clientes
   where telefone in (
     p_tel,
     case when p_tel ~ '^55\d{10}$' then substr(p_tel, 1, 4) || '9' || substr(p_tel, 5) end,
     case when p_tel ~ '^55\d{2}9\d{8}$' then substr(p_tel, 1, 4) || substr(p_tel, 6) end)
   limit 1
$$;
revoke all on function public.wa_cliente_por_telefone(text) from public, anon;
grant execute on function public.wa_cliente_por_telefone(text) to authenticated, service_role;

-- Novo cliente cadastrado (pelo site, agente ou CRM) já aparece ligado à conversa existente
create or replace function public.tg_wa_vincular_cliente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.wa_conversas
     set cliente_id = new.id
   where cliente_id is null
     and public.wa_cliente_por_telefone(telefone) = new.id;
  return null;
end $$;
drop trigger if exists t_wa_vincular_cliente on public.clientes;
create trigger t_wa_vincular_cliente after insert or update of telefone on public.clientes
for each row execute function public.tg_wa_vincular_cliente();

-- Tempo real: mensagens novas aparecem no CRM na hora
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.wa_conversas; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.wa_mensagens; exception when duplicate_object then null; end;
  end if;
end $$;


-- #####################################################################
-- ### notificacoes.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM
--  Notificações no celular (Web Push): pedido novo, mensagem no WhatsApp
--  e atualizações (status de pedido, estoque acabando) chegam mesmo com o
--  CRM fechado.
--  Rode DEPOIS do schema.sql, site-pedidos.sql e whatsapp.sql:
--  Supabase > SQL Editor > New query > cole tudo > Run
--  (pode rodar mais de uma vez sem problema)
--
--  Quem envia é a Edge Function "push" (supabase/functions/push).
--  Os gatilhos abaixo só avisam a função: nunca atrasam nem bloqueiam um pedido.
-- =====================================================================

-- pg_net: deixa o banco chamar a Edge Function (Database > Extensions > pg_net)
create extension if not exists pg_net;

-- 1. Aparelhos inscritos: um por celular/navegador de cada pessoa da equipe
create table if not exists public.push_inscricoes (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  endpoint       text not null unique,                   -- endereço de entrega da Apple/Google/Mozilla
  p256dh         text not null,
  auth           text not null,
  dispositivo    text,                                   -- ex.: "iPhone", para mostrar no CRM
  tipos          text[] not null default '{pedidos,whatsapp,atualizacoes}',
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
create index if not exists idx_push_user on public.push_inscricoes(user_id);

alter table public.push_inscricoes enable row level security;
drop policy if exists push_proprio on public.push_inscricoes;
-- cada pessoa vê e apaga só os próprios aparelhos
create policy push_proprio on public.push_inscricoes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, delete on public.push_inscricoes to authenticated;

-- Inscrever / atualizar este aparelho (se o celular trocou de login, passa para o usuário atual)
create or replace function public.push_registrar(p_endpoint text, p_p256dh text, p_auth text, p_dispositivo text, p_tipos text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login no CRM'; end if;
  insert into public.push_inscricoes (user_id, endpoint, p256dh, auth, dispositivo, tipos)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_dispositivo, coalesce(p_tipos, '{pedidos,whatsapp,atualizacoes}'))
  on conflict (endpoint) do update
     set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         dispositivo = excluded.dispositivo, tipos = excluded.tipos, atualizado_em = now();
end $$;
revoke all on function public.push_registrar(text, text, text, text, text[]) from public, anon;
grant execute on function public.push_registrar(text, text, text, text, text[]) to authenticated;

-- 2. Configuração interna: endereço da Edge Function e senha que só o banco e a função conhecem.
--    Ninguém de fora lê esta tabela (RLS sem políticas).
create table if not exists public.push_config (
  id       integer primary key default 1 check (id = 1),
  url      text not null,
  segredo  text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
-- Endereço da função "push" no projeto da DG (cisykkqmyffekenyrmcn).
-- Rodar de novo corrige o endereço (antes vinha o do projeto da tabacaria).
insert into public.push_config (id, url)
values (1, 'https://cisykkqmyffekenyrmcn.supabase.co/functions/v1/push')
on conflict (id) do update set url = excluded.url;

-- 3. Avisa a Edge Function (assíncrono: o pg_net envia depois que a transação termina)
--    ator = quem fez a mudança no CRM; essa pessoa não é notificada da própria ação.
create or replace function public.push_disparar(p_evento text, p_id uuid, p_extra jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare c public.push_config;
begin
  select * into c from public.push_config where id = 1;
  if c.url is null or not exists (select 1 from public.push_inscricoes) then return; end if;
  perform net.http_post(
    url := c.url,
    body := jsonb_build_object('evento', p_evento, 'id', p_id, 'ator', auth.uid(), 'extra', p_extra),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-segredo', c.segredo),
    timeout_milliseconds := 8000);
exception when others then
  raise warning 'push_disparar: %', sqlerrm;   -- notificação nunca derruba um pedido
end $$;
revoke all on function public.push_disparar(text, uuid, jsonb) from public, anon, authenticated;

-- Pedido novo (site, agente, CRM) e mudança de status
create or replace function public.tg_push_pedidos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.push_disparar('pedido_novo', new.id);
  elsif new.status is distinct from old.status then
    perform public.push_disparar('pedido_status', new.id, jsonb_build_object('de', old.status, 'para', new.status));
  end if;
  return null;
end $$;
drop trigger if exists t_push_pedidos on public.pedidos;
create trigger t_push_pedidos after insert or update of status on public.pedidos
for each row execute function public.tg_push_pedidos();

-- Mensagem do cliente no WhatsApp
-- (só se o whatsapp.sql já foi rodado; rodou depois? rode este arquivo de novo)
create or replace function public.tg_push_wa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direcao = 'entrada' then perform public.push_disparar('wa_entrada', new.id); end if;
  return null;
end $$;
do $$
begin
  if to_regclass('public.wa_mensagens') is not null then
    drop trigger if exists t_push_wa on public.wa_mensagens;
    create trigger t_push_wa after insert on public.wa_mensagens
    for each row execute function public.tg_push_wa();
  else
    raise notice 'wa_mensagens não existe (falta o whatsapp.sql): aviso de conversas fica para depois';
  end if;
end $$;

-- Estoque: avisa quando entra na faixa "repor" (3 ou menos) e quando esgota (0)
-- (a coluna estoque vem do site-pedidos.sql)
create or replace function public.tg_push_estoque() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estoque is not null and new.estoque <= 3
     and (old.estoque is null or old.estoque > 3 or (new.estoque = 0 and old.estoque > 0)) then
    perform public.push_disparar('estoque', new.id, jsonb_build_object('nome', new.nome, 'estoque', new.estoque));
  end if;
  return null;
end $$;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'produtos' and column_name = 'estoque') then
    drop trigger if exists t_push_estoque on public.produtos;
    create trigger t_push_estoque after update of estoque on public.produtos
    for each row execute function public.tg_push_estoque();
  else
    raise notice 'produtos.estoque não existe (falta o site-pedidos.sql): aviso de estoque fica para depois';
  end if;
end $$;


-- #####################################################################
-- ### tarefas.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · TAREFAS (seção "Tarefas" da Visão geral do CRM)
--  Rode DEPOIS do schema.sql (Supabase > SQL Editor > Run).
--  Pode rodar de novo: não apaga nada.
--
--  Lista de tarefas da equipe, com prioridade (alta, média, baixa) e
--  status (a fazer, fazendo, feita), alterados direto na Visão geral.
--  Só a equipe logada vê e edita (o site e os visitantes não enxergam).
-- =====================================================================

create table if not exists public.tarefas (
  id            uuid primary key default gen_random_uuid(),
  titulo        text not null check (length(trim(titulo)) > 0),
  descricao     text,
  prioridade    text not null default 'media'   check (prioridade in ('alta', 'media', 'baixa')),
  status        text not null default 'a_fazer' check (status in ('a_fazer', 'fazendo', 'feita')),
  prazo         date,                                     -- opcional
  responsavel   text,                                     -- nome de quem vai fazer (opcional)
  criado_por    text,                                     -- nome de quem criou no CRM
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  concluida_em  timestamptz                               -- preenchido quando vira "feita"
);

create index if not exists tarefas_status_idx on public.tarefas (status, prioridade);

drop trigger if exists t_tarefas_upd on public.tarefas;
create trigger t_tarefas_upd before update on public.tarefas
for each row execute function public.tg_atualizado_em();

-- data de conclusão automática
create or replace function public.tg_tarefa_concluida() returns trigger
language plpgsql as $$
begin
  if new.status = 'feita' and (tg_op = 'INSERT' or old.status is distinct from 'feita') then
    new.concluida_em := now();
  elsif new.status <> 'feita' then
    new.concluida_em := null;
  end if;
  return new;
end $$;

drop trigger if exists t_tarefas_concluida on public.tarefas;
create trigger t_tarefas_concluida before insert or update on public.tarefas
for each row execute function public.tg_tarefa_concluida();

alter table public.tarefas enable row level security;
drop policy if exists equipe_total on public.tarefas;
create policy equipe_total on public.tarefas for all to authenticated using (true) with check (true);
revoke all on public.tarefas from anon;
grant select, insert, update, delete on public.tarefas to authenticated;

-- tempo real: tarefa criada/alterada por um aparece na hora para os outros
do $$ begin
  alter publication supabase_realtime add table public.tarefas;
exception when duplicate_object then null; when undefined_object then null;
end $$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Notificação no celular quando alguém cria uma tarefa (usa o notificacoes.sql).
-- Vai para TODOS os aparelhos inscritos, inclusive os de quem criou (assim o
-- celular avisa mesmo quando a tarefa foi criada no computador com o mesmo login).
-- Se o notificacoes.sql ainda não foi rodado, este trecho só avisa e segue;
-- rode este arquivo de novo depois.
-- ---------------------------------------------------------------------
create or replace function public.tg_push_tarefa() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.push_config;
begin
  select * into c from public.push_config where id = 1;
  if c.url is null or not exists (select 1 from public.push_inscricoes where 'tarefas' = any(tipos)) then return null; end if;
  perform net.http_post(
    url := c.url,
    body := jsonb_build_object('evento', 'tarefa_nova', 'id', new.id, 'ator', null, 'extra', '{}'::jsonb),  -- ator nulo: ninguém fica de fora
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-segredo', c.segredo),
    timeout_milliseconds := 8000);
  return null;
exception when others then
  raise warning 'tg_push_tarefa: %', sqlerrm;   -- notificação nunca impede de salvar a tarefa
  return null;
end $$;

do $$
begin
  if to_regclass('public.push_config') is not null then
    drop trigger if exists t_push_tarefa on public.tarefas;
    create trigger t_push_tarefa after insert on public.tarefas
    for each row execute function public.tg_push_tarefa();
    -- aparelhos já inscritos passam a receber "Tarefas novas" (dá para desligar em Ativar notificações)
    update public.push_inscricoes set tipos = array_append(tipos, 'tarefas') where not ('tarefas' = any(tipos));
    alter table public.push_inscricoes alter column tipos set default '{pedidos,whatsapp,atualizacoes,tarefas}';
  else
    raise notice 'push_config não existe (falta o notificacoes.sql): aviso de tarefas no celular fica para depois';
  end if;
end $$;


-- #####################################################################
-- ### destaques.sql
-- #####################################################################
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


-- #####################################################################
-- ### notificacoes-permissoes.sql
-- #####################################################################
-- =====================================================================
--  DG COSMETICS · CRM — Permissões da função "push" (notificações)
--  A Edge Function usa o service_role para ler os aparelhos inscritos
--  (push_inscricoes), o segredo (push_config) e os dados do aviso
--  (pedidos, clientes, wa_mensagens, wa_conversas, tarefas).
--  Sem estas permissões ela recebe "permission denied" e não envia nada.
--  Rode uma vez no SQL Editor do Supabase. Pode rodar de novo sem problema.
-- =====================================================================
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- tabelas criadas no futuro também já nascem liberadas para o service_role
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;


-- ===== meus-pedidos.sql =====
-- =============================================================
-- DG Cosmetics — "Meus pedidos" do site (meus-pedidos.html)
-- O cliente digita o celular e vê o status dos pedidos dele.
-- Rode uma vez no SQL Editor do Supabase (projeto cisykkqmyffekenyrmcn).
--
-- Só devolve o necessário para acompanhar: nº, data, status, itens e total.
-- Nome, endereço, e-mail e forma de pagamento NÃO saem daqui.
-- Checkouts abertos e abandonados (sem tentativa de pagamento) não aparecem.
-- =============================================================

create or replace function public.loja_meus_pedidos(p_telefone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_tel text := public._fone(p_telefone);
  r jsonb;
begin
  -- celular brasileiro completo: 55 + DDD + número (12 ou 13 dígitos)
  if v_tel is null or length(v_tel) not between 12 and 13 then
    return jsonb_build_object('ok', false, 'erro', 'telefone');
  end if;
  perform pg_sleep(0.3);   -- deixa lenta a tentativa de varrer números em massa

  select coalesce(jsonb_agg(s.x), '[]'::jsonb) into r from (
    select jsonb_build_object(
             'numero',        p.numero,
             'status',        p.status,
             'criado_em',     p.criado_em,
             'atualizado_em', p.atualizado_em,
             'tipo_entrega',  p.tipo_entrega,
             'frete',         p.taxa_entrega,
             'total',         p.total,
             'itens', (select coalesce(jsonb_agg(jsonb_build_object('produto', i.produto, 'quantidade', i.quantidade)), '[]'::jsonb)
                         from public.pedido_itens i where i.pedido_id = p.id)
           ) as x
      from public.pedidos p
      join public.clientes c on c.id = p.cliente_id
     where c.telefone = v_tel
       and p.status <> 'fora_horario'
       and coalesce(p.pagamento_status, '') <> 'checkout'
     order by p.criado_em desc
     limit 10
  ) s;

  return jsonb_build_object('ok', true, 'pedidos', r);
end $$;

revoke all on function public.loja_meus_pedidos(text) from public;
grant execute on function public.loja_meus_pedidos(text) to anon, authenticated;


notify pgrst, 'reload schema';
