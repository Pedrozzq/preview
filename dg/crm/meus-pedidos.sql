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
