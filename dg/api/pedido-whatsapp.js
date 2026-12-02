/**
 * DG Cosmetics — Pedido enviado pelo WhatsApp (botão "ou envie o pedido pelo WhatsApp").
 *
 * Vercel Serverless Function: POST /api/pedido-whatsapp
 * Corpo: { items:[{id, name, brand, price, qty}], entrega:{nome, email, fone, cep, rua, ...}, cupom }
 *
 * Antes de abrir o WhatsApp, o site chama esta função para:
 *   - cadastrar (ou completar) o cliente no CRM pelo telefone;
 *   - criar o pedido como "Aguardando pagamento" (o pagamento é combinado na conversa).
 * Os preços, a promoção, o cupom e o frete são conferidos aqui pelo catálogo do servidor,
 * do mesmo jeito que no checkout do Mercado Pago (api/create-preference.js).
 * Nunca trava o cliente: se o CRM falhar, o site abre o WhatsApp do mesmo jeito.
 *
 * Configuração: CRM_CHAVE (a mesma do checkout, ver api/_lib/crm.js).
 */
import { validarSacola } from './_lib/catalogo.js';
import { validarCupomAoVivo } from './_lib/cupons.js';
import { descontoDecants } from './_lib/promocoes.js';
import { calcularFrete } from './_lib/frete.js';
import { catalogoAoVivo, registrarPagamento } from './_lib/crm.js';

const CAMPOS = ['nome', 'email', 'fone', 'cep', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];
const corta = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 150);

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método não suportado.' });
    try {
        var body = req.body || {};
        if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }

        var entrega = {};
        var bruta = body.entrega && typeof body.entrega === 'object' ? body.entrega : {};
        CAMPOS.forEach(function (k) { entrega[k] = corta(bruta[k]); });
        var digitos = entrega.fone.replace(/\D/g, '');
        if (entrega.nome.length < 3 || digitos.length < 10) {
            return res.status(400).json({ ok: false, error: 'Nome e WhatsApp são obrigatórios.' });
        }

        var items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
        var sacola = validarSacola(items, await catalogoAoVivo());
        if (sacola.erros.length || !sacola.itens.length) {
            console.warn('Pedido WhatsApp: sacola recusada:', sacola.erros.join(' | '));
            return res.status(400).json({ ok: false, error: sacola.erros.join(' ') || 'Carrinho vazio.' });
        }

        var subtotal = sacola.total;
        var promo = descontoDecants(sacola.itens);
        var total = Math.round((subtotal - promo.desconto) * 100) / 100;
        var desconto = promo.desconto;
        var cupom = await validarCupomAoVivo(body.cupom, total, { telefone: entrega.fone });
        var cupomOk = cupom.ok && cupom.desconto > 0;
        if (cupomOk) {
            desconto = Math.round((desconto + cupom.desconto) * 100) / 100;
            total = Math.round((total - cupom.desconto) * 100) / 100;
        }
        var frete = calcularFrete(subtotal, entrega.cep);

        var ref = 'WA-' + Date.now().toString(36).toUpperCase();
        var crm = await registrarPagamento({
            ref: ref,
            pagamentoStatus: 'pending',            // vira "Aguardando pagamento" no CRM (não baixa estoque)
            cliente: { nome: entrega.nome, telefone: entrega.fone, email: entrega.email },
            entrega: entrega,
            itens: sacola.itens,
            desconto: desconto,
            frete: frete,
            cupom: cupomOk ? cupom.code : null,
            observacoes: 'pedido enviado pelo WhatsApp (pagamento a combinar)'
        });
        if (!crm || !crm.ok) {
            console.error('Pedido WhatsApp não gravado no CRM:', crm && crm.motivo);
            return res.status(502).json({ ok: false, error: 'CRM indisponível.' });
        }
        return res.status(201).json({
            ok: true, pedido: crm.numero,
            total: Math.round((total + frete) * 100) / 100, frete: frete
        });
    } catch (err) {
        console.error('Pedido WhatsApp:', err && err.message);
        return res.status(500).json({ ok: false, error: 'Não foi possível registrar o pedido.' });
    }
}
