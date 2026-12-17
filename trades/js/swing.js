/* Swing trade: a pessoa lança o ativo, o preço e a quantidade; a página acompanha a cotação em tempo real
 * e mostra o resultado em % e em R$ (mesmo sistema do meu-dashboard, salvo neste navegador). */
window.Swing = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const dataBR = iso => iso ? iso.split('-').reverse().join('/') : '—';
  const numero = t => { const s = String(t ?? '').trim().replace(/\s/g, '').replace(/^R\$|^US\$|^\$/i, ''); if (!s) return NaN; return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); };
  const moeda = (v, m = 'BRL') => v == null || !isFinite(v) ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: m, minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 1 && v !== 0 ? 6 : 2 }).format(v);
  const moedaSinal = (v, m = 'BRL') => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + moeda(Math.abs(v), m);
  const pct = v => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2).replace('.', ',') + '%';
  const sinal = v => !isFinite(v) || !v ? '' : v > 0 ? 'up' : 'down';
  const qtdTxt = q => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 }).format(q);
  const precoCampo = v => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 1 ? 8 : 2, useGrouping: false }).format(v);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  let ctx = null, raiz = null, off = null, tick = null;
  const posicoes = () => ctx.state().swing;
  const Q = () => window.Quotes;

  // ---------- assinatura das cotações (roda mesmo fora da aba, para a alocação usar) ----------
  function assinar() {
    if (!ctx) return;
    Q().assinar('swing', posicoes().filter(p => !p.fechado).map(p => ({ fonte: p.fonte, simbolo: p.simbolo, moeda: p.moeda })));
  }

  // valores de uma posição aberta, em reais
  function calc(p) {
    const c = Q().cot[p.simbolo], preco = c ? c.preco : null;
    const fx = p.moeda === 'USD' ? Q().usdbrl : 1;
    const investido = p.preco * p.qtd;
    if (preco == null) return { preco, investido, investidoBRL: fx ? investido * fx : null };
    const atual = preco * p.qtd, resultado = atual - investido;
    return { preco, investido, atual, resultado, pct: (preco / p.preco - 1) * 100, dia: c.anterior ? (preco / c.anterior - 1) * 100 : null,
      investidoBRL: fx ? investido * fx : null, atualBRL: fx ? atual * fx : null, resultadoBRL: fx ? resultado * fx : null };
  }
  function totais() {
    let inv = 0, atual = 0;
    posicoes().filter(p => !p.fechado).forEach(p => { const v = calc(p); if (v.atualBRL != null) { inv += v.investidoBRL; atual += v.atualBRL; } else if (v.investidoBRL != null) { inv += v.investidoBRL; atual += v.investidoBRL; } });
    return { investido: inv, atual, resultado: atual - inv };
  }

  // resumo por ativo (posições abertas), usado pela Alocação
  function classe(p) {
    if (p.fonte === 'binance') return 'Cripto';
    if (/\.SA$/.test(p.simbolo || '')) return /11$/.test(p.ativo) ? 'FIIs e ETFs (B3)' : 'Ações B3';
    return 'Exterior (EUA)';
  }
  function resumo() {
    return posicoes().filter(p => !p.fechado).map(p => {
      const v = calc(p);
      const inv = v.investidoBRL ?? 0, atual = v.atualBRL ?? inv;
      return { id: p.id, ativo: p.ativo, classe: classe(p), moeda: p.moeda, qtd: p.qtd, investido: inv, atual, resultado: atual - inv, aoVivo: v.atualBRL != null };
    });
  }

  // ---------- tela ----------
  function montar(el) {
    raiz = el;
    el.innerHTML = `
      <div class="card sw-form-card" id="sw-sec-nova">
        <div class="card-h"><div><h2>Adicionar ativo</h2><p>B3, EUA e cripto · ex.: PETR4, BOVA11, AAPL, BTC. Toque na cotação ao lado do nome para usar como preço de compra.</p></div></div>
        <form class="sw-form" id="sw-form" autocomplete="off" novalidate>
          <label class="f sw-ativo-lab"><span class="sw-topo"><span>Ativo</span><button type="button" class="sw-cot" id="sw-cot" hidden title="Usar como preço de compra"></button></span>
            <input id="sw-ativo" placeholder="Ex.: PETR4, Apple, BTC" maxlength="30" style="text-transform:uppercase" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="sw-sug">
            <ul class="sug" id="sw-sug" role="listbox" hidden></ul></label>
          <label class="f"><span class="sw-topo"><span>Preço de compra</span><span class="sw-moeda" role="group" aria-label="Moeda"><button type="button" data-moeda="BRL" aria-pressed="true">R$</button><button type="button" data-moeda="USD" aria-pressed="false">US$</button></span></span>
            <input id="sw-preco" inputmode="decimal" placeholder="R$ 0,00"></label>
          <label class="f"><span class="sw-topo"><span>Quantidade</span></span><input id="sw-qtd" inputmode="decimal" placeholder="100"></label>
          <label class="f"><span class="sw-topo"><span>Data da compra</span></span><input id="sw-data" type="date"></label>
          <button class="btn lime" type="submit" id="sw-add">Adicionar</button>
          <p class="sw-erro" id="sw-erro" role="alert" hidden></p>
        </form>
      </div>
      <section class="grid g4" id="sw-resumo"></section>
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-h" style="padding:18px 20px 14px"><div><h2>Posições abertas</h2><p>Cotação atual pisca quando muda. Resultado em reais (ativos em dólar convertidos pelo câmbio de agora).</p></div><span class="sw-status" id="sw-status"></span></div>
        <div class="sheet-wrap" style="border:0;border-top:1px solid var(--line);border-radius:0"><table class="sheet">
          <thead><tr><th>Ativo</th><th class="num">Qtd</th><th class="num">Compra</th><th class="num">Cotação atual</th><th class="num">Resultado %</th><th class="num">Resultado R$</th><th class="num">Valor atual</th><th></th></tr></thead>
          <tbody id="sw-abertas"></tbody></table></div>
      </div>
      <div class="card"><div class="card-h"><div><h2>Resultado geral</h2><p>Posições encerradas + posições abertas.</p></div></div><div id="sw-geral"></div></div>
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-h" style="padding:18px 20px 14px"><div><h2>Posições encerradas</h2><p id="sw-fech-conta">Use "Encerrar" numa posição aberta para registrar a venda.</p></div></div>
        <div class="sheet-wrap" style="border:0;border-top:1px solid var(--line);border-radius:0"><table class="sheet">
          <thead><tr><th>Ativo</th><th class="num">Qtd</th><th class="num">Compra</th><th class="num">Venda</th><th class="num">Período</th><th class="num">Dias</th><th class="num">Resultado %</th><th class="num">Resultado R$</th><th></th></tr></thead>
          <tbody id="sw-fechadas"></tbody><tfoot id="sw-fechadas-tot"></tfoot></table></div>
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-h" style="padding:18px 20px 14px"><div><h2>Histórico de posições</h2><p>Compras e vendas, da mais recente para a mais antiga.</p></div></div>
        <div class="sheet-wrap" style="border:0;border-top:1px solid var(--line);border-radius:0"><table class="sheet">
          <thead><tr><th>Data</th><th>Operação</th><th>Ativo</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Total</th><th class="num">Situação</th></tr></thead>
          <tbody id="sw-historico"></tbody></table></div>
      </div>
      <p class="hint">Cripto: cotação em tempo real (Binance). Ações e ETFs: Yahoo Finance, atualizado a cada 20 s; na B3 a cotação pode ter até 15 min de atraso. Custos de corretagem e impostos não estão incluídos.</p>`;
    $('#sw-data').value = hoje();
    $('#sw-form').addEventListener('submit', adicionar);
    el.addEventListener('click', acaoTabela);
    sugestoes();
    el.querySelectorAll('.sw-moeda button').forEach(b => b.addEventListener('click', e => { e.preventDefault(); moedaManual = true; marcarMoeda(b.dataset.moeda); cotacaoDoCampo(true); }));
    $('#sw-cot').addEventListener('click', e => { e.preventDefault(); const pr = $('#sw-preco'); if (e.currentTarget.dataset.preco) { pr.value = e.currentTarget.dataset.preco; pr.focus(); } });
  }

  // sugestões no campo Ativo
  function sugestoes() {
    const inp = $('#sw-ativo'), ul = $('#sw-sug');
    let itens = [], sel = -1;
    const fechar = () => { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); sel = -1; };
    const marcar = k => { sel = k; [...ul.children].forEach((li, i) => li.setAttribute('aria-selected', i === k)); ul.children[k]?.scrollIntoView({ block: 'nearest' }); };
    const escolher = k => { if (!itens[k]) return; inp.value = itens[k][0]; fechar(); moedaManual = false; cotacaoDoCampo(true); $('#sw-preco').focus(); };
    const filtrar = () => {
      itens = Q().buscar(inp.value);
      if (!itens.length) return fechar();
      ul.innerHTML = itens.map((a, i) => `<li role="option" data-k="${i}" aria-selected="false"><b>${esc(a[0])}</b><span>${esc(a[1])}</span><em class="m-${a[2] === 'B3' ? 'b3' : a[2] === 'EUA' ? 'eua' : 'cr'}">${a[2]}</em></li>`).join('');
      ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); sel = -1;
    };
    inp.addEventListener('input', () => { filtrar(); cotacaoDoCampo(false); });
    inp.addEventListener('focus', filtrar);
    inp.addEventListener('keydown', e => {
      if (ul.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); marcar(Math.min(sel + 1, itens.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(Math.max(sel - 1, 0)); }
      else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); escolher(sel); }
      else if (e.key === 'Escape') fechar();
    });
    ul.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); escolher(+li.dataset.k); } });
    inp.addEventListener('blur', () => setTimeout(fechar, 120));
  }

  let moedaManual = false;
  const moedaSel = () => raiz.querySelector('.sw-moeda [aria-pressed="true"]')?.dataset.moeda || 'BRL';
  function marcarMoeda(m) {
    raiz.querySelectorAll('.sw-moeda button').forEach(b => b.setAttribute('aria-pressed', b.dataset.moeda === m));
    $('#sw-preco').placeholder = m === 'USD' ? 'US$ 0,00' : 'R$ 0,00';
  }

  // cotação do ativo digitado (acima do campo)
  let cotTimer = null, cotPedido = 0;
  const cotCache = {};
  const esconderCot = () => { const b = $('#sw-cot'); if (b) { b.hidden = true; b.textContent = ''; } };
  function cotacaoDoCampo(imediato) {
    clearTimeout(cotTimer);
    const inp = $('#sw-ativo'), b = $('#sw-cot'); if (!inp || !b) return;
    const t = inp.value.trim();
    if (t.length < 2) { cotPedido++; esconderCot(); return; }
    const buscar = async () => {
      const meu = ++cotPedido, pref = moedaManual ? moedaSel() : null, chave = t.toUpperCase() + '|' + (pref || '');
      let r = cotCache[chave] && Date.now() - cotCache[chave].em < 15000 ? cotCache[chave].r : null;
      if (!r) {
        b.hidden = false; b.className = 'sw-cot carregando'; b.textContent = 'buscando cotação…';
        try { r = await Q().resolver(t, pref); cotCache[chave] = { r, em: Date.now() }; } catch { r = null; }
      }
      if (meu !== cotPedido) return;
      if (!r) return esconderCot();
      if (!moedaManual) marcarMoeda(r.moeda);
      const m = moedaSel();
      let valor = r.preco, aprox = '';
      if (m !== r.moeda) { const fx = await Q().cambio(); if (meu !== cotPedido) return; if (fx) { valor = m === 'BRL' ? r.preco * fx : r.preco / fx; aprox = '≈ '; } }
      b.className = 'sw-cot';
      b.dataset.preco = precoCampo(valor);
      b.innerHTML = `<i class="sw-ponto"></i>${esc(r.ativo)} ${aprox}${moeda(valor, aprox || m === r.moeda ? m : r.moeda)}<small>${r.fonte === 'binance' ? 'agora' : r.simbolo.endsWith('.SA') ? 'agora · B3' : 'agora · EUA'}</small>`;
      b.hidden = false;
    };
    if (imediato) buscar(); else cotTimer = setTimeout(buscar, 650);
  }

  const erroForm = msg => { const e = $('#sw-erro'); e.textContent = msg || ''; e.hidden = !msg; };
  async function adicionar(ev) {
    ev.preventDefault();
    const preco = numero($('#sw-preco').value), qtd = numero($('#sw-qtd').value), data = $('#sw-data').value;
    if (!$('#sw-ativo').value.trim()) return erroForm('Informe o ativo.');
    if (!(preco > 0)) return erroForm('Informe o preço de compra.');
    if (!(qtd > 0)) return erroForm('Informe a quantidade.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data > hoje()) return erroForm('Data da compra inválida.');
    const btn = $('#sw-add'); btn.disabled = true; btn.textContent = 'Buscando cotação…'; erroForm('');
    try {
      const pago = moedaSel();
      const a = await Q().resolver($('#sw-ativo').value, pago);
      let precoAtivo = preco, extra = {};
      if (pago !== a.moeda) {   // ex.: ação dos EUA paga em R$ — converte pelo câmbio de hoje
        const fx = await Q().cambio();
        if (!fx) throw new Error('Não consegui o câmbio do dólar agora. Tente de novo em instantes.');
        precoAtivo = pago === 'BRL' ? preco / fx : preco * fx;
        extra = { moedaCompra: pago, precoCompra: preco, cambioCompra: fx };
      }
      posicoes().unshift({ id: uid(), ativo: a.ativo, fonte: a.fonte, simbolo: a.simbolo, moeda: a.moeda, preco: precoAtivo, qtd, data, fechado: false, ...extra, criado: Date.now() });
      ctx.save(); assinar();
      $('#sw-ativo').value = ''; esconderCot(); moedaManual = false; marcarMoeda('BRL'); $('#sw-preco').value = ''; $('#sw-qtd').value = ''; $('#sw-data').value = hoje();
      $('#sw-ativo').focus(); desenhar(); ctx.toast(a.ativo + ' adicionado');
    } catch (e) { erroForm(e.message || 'Não foi possível adicionar.'); }
    finally { btn.disabled = false; btn.textContent = 'Adicionar'; }
  }

  function acaoTabela(ev) {
    const b = ev.target.closest('[data-sw]'); if (!b) return;
    const p = posicoes().find(x => x.id === b.dataset.id); if (!p) return;
    const acao = b.dataset.sw;
    if (acao === 'grafico') return ctx.openChart(p.ativo);
    if (acao === 'excluir') {
      if (!confirm(`Excluir a posição de ${p.ativo}? Isso não pode ser desfeito.`)) return;
      ctx.state().swing = posicoes().filter(x => x.id !== p.id);
    } else if (acao === 'encerrar') {
      const atual = Q().cot[p.simbolo]?.preco ?? p.preco;
      ctx.openModal(`Encerrar ${p.ativo}`, `
        <form id="sw-venda" class="form">
          <label class="f">Preço de venda (${p.moeda === 'USD' ? 'US$' : 'R$'})<input id="sw-pv" inputmode="decimal" value="${String(+atual.toFixed(atual < 1 ? 6 : 2)).replace('.', ',')}"></label>
          <label class="f">Data da venda<input id="sw-dv" type="date" value="${hoje()}"></label>
          <p class="hint full">Compra: ${moeda(p.preco, p.moeda)} × ${qtdTxt(p.qtd)}. O preço sugerido é a cotação de agora.</p>
          <div class="modal-actions full" style="margin-top:0"><button type="button" class="btn" data-close>Cancelar</button><button class="btn lime">Registrar venda</button></div>
        </form>`);
      $('#sw-venda').onsubmit = e => {
        e.preventDefault();
        const venda = numero($('#sw-pv').value); if (!(venda > 0)) return ctx.toast('Preço de venda inválido');
        Object.assign(p, { fechado: true, precoVenda: venda, dataVenda: $('#sw-dv').value || hoje(), cambioVenda: p.moeda === 'USD' ? Q().usdbrl : null });
        ctx.save(); ctx.closeModal(); assinar(); desenhar(); ctx.toast('Venda registrada');
      };
      setTimeout(() => $('#sw-pv')?.select(), 50);
      return;
    } else if (acao === 'reabrir') {
      Object.assign(p, { fechado: false, precoVenda: null, dataVenda: null, cambioVenda: null });
    }
    ctx.save(); assinar(); desenhar();
  }

  const ultimo = {};
  const segundos = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 5 ? 'agora' : s < 60 ? `há ${s} s` : `há ${Math.floor(s / 60)} min`; };
  function desenhar() {
    if (!raiz || !raiz.isConnected) return;
    const todas = posicoes(), abertas = todas.filter(p => !p.fechado), fechadas = todas.filter(p => p.fechado);
    let totInv = 0, totAtual = 0, faltam = false;
    $('#sw-abertas').innerHTML = abertas.length ? abertas.map(p => {
      const v = calc(p), m = p.moeda;
      if (v.atualBRL != null) { totInv += v.investidoBRL; totAtual += v.atualBRL; } else faltam = true;
      const pisca = v.preco != null && ultimo[p.id] != null && v.preco !== ultimo[p.id] ? (v.preco > ultimo[p.id] ? ' flash-up' : ' flash-down') : '';
      ultimo[p.id] = v.preco;
      const fonte = p.fonte === 'binance' ? 'tempo real' : p.simbolo.endsWith('.SA') ? 'B3' : 'EUA';
      return `<tr>
        <td><b class="sw-cod">${esc(p.ativo)}</b><small class="sw-sub">${dataBR(p.data)} · ${fonte}${m === 'USD' ? ' · US$' : ''}</small></td>
        <td class="num">${qtdTxt(p.qtd)}</td>
        <td class="num">${moeda(p.preco, m)}${p.moedaCompra && p.moedaCompra !== m ? `<small class="sw-sub">pago ${moeda(p.precoCompra, p.moedaCompra)}</small>` : ''}</td>
        <td class="num ${v.preco != null ? sinal(v.preco - p.preco) : ''}${pisca}"><b>${v.preco != null ? moeda(v.preco, m) : '…'}</b></td>
        <td class="num ${sinal(v.pct)}"><b>${pct(v.pct)}</b></td>
        <td class="num ${sinal(v.resultadoBRL)}"><b>${moedaSinal(v.resultadoBRL)}</b>${m === 'USD' && v.resultado != null ? `<small class="sw-sub">${moedaSinal(v.resultado, 'USD')}</small>` : ''}</td>
        <td class="num">${moeda(v.atualBRL)}</td>
        <td class="sw-acoes"><button class="btn sm" data-sw="grafico" data-id="${p.id}">Gráfico</button><button class="btn sm" data-sw="encerrar" data-id="${p.id}">Encerrar</button><button class="x" data-sw="excluir" data-id="${p.id}" aria-label="Excluir">✕</button></td>
      </tr>`;
    }).join('') : '<tr><td colspan="8" class="sw-vazio">Nenhuma posição aberta. Adicione acima o ativo que você comprou.</td></tr>';

    const res = totAtual - totInv;
    $('#sw-resumo').innerHTML = `
      <div class="metric"><div class="k">Investido</div><div class="v">${moeda(totInv)}</div><div class="h">${abertas.length} posição(ões) aberta(s)</div></div>
      <div class="metric"><div class="k">Valor atual</div><div class="v">${moeda(totAtual)}</div><div class="h">quantidade × cotação de agora</div></div>
      <div class="metric hero"><div class="k">Resultado</div><div class="v ${sinal(res)}">${moedaSinal(res)}</div><div class="h">${faltam ? 'algumas cotações ainda estão chegando' : 'das posições abertas'}</div></div>
      <div class="metric"><div class="k">Rentabilidade</div><div class="v ${sinal(res)}">${totInv ? pct(res / totInv * 100) : '—'}</div><div class="h">sobre o valor investido</div></div>`;

    const tempos = abertas.map(p => Q().cot[p.simbolo]?.em).filter(Boolean);
    $('#sw-status').innerHTML = Q().erro && abertas.some(p => p.fonte === 'yahoo') ? `<span class="down">${esc(Q().erro)}</span>` : tempos.length ? `<i class="sw-ponto"></i> atualizado ${segundos(Math.max(...tempos))}` : '';

    // posições encerradas
    const dias = (a, b) => !a || !b ? null : Math.max(0, Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5));
    const concl = fechadas.map(p => {
      const fx = p.moeda === 'USD' ? (p.cambioVenda || Q().usdbrl) : 1, r = (p.precoVenda - p.preco) * p.qtd;
      return { p, r, rBRL: fx ? r * fx : null, invBRL: fx ? p.preco * p.qtd * fx : null, rp: (p.precoVenda / p.preco - 1) * 100, d: dias(p.data, p.dataVenda) };
    }).sort((a, b) => (b.p.dataVenda || '').localeCompare(a.p.dataVenda || ''));
    $('#sw-fech-conta').textContent = concl.length ? `${concl.length} trade${concl.length === 1 ? '' : 's'} concluído${concl.length === 1 ? '' : 's'}.` : 'Use "Encerrar" numa posição aberta para registrar a venda.';
    $('#sw-fechadas').innerHTML = concl.length ? concl.map(({ p, r, rBRL, rp, d }) => `<tr>
        <td><b class="sw-cod">${esc(p.ativo)}</b>${p.moeda === 'USD' ? '<small class="sw-sub">US$</small>' : ''}</td>
        <td class="num">${qtdTxt(p.qtd)}</td><td class="num">${moeda(p.preco, p.moeda)}</td><td class="num">${moeda(p.precoVenda, p.moeda)}</td>
        <td class="num">${dataBR(p.data)} → ${dataBR(p.dataVenda)}</td><td class="num">${d ?? '—'}</td>
        <td class="num ${sinal(rp)}"><b>${pct(rp)}</b></td>
        <td class="num ${sinal(rBRL)}"><b>${moedaSinal(rBRL)}</b>${p.moeda === 'USD' ? `<small class="sw-sub">${moedaSinal(r, 'USD')}</small>` : ''}</td>
        <td class="sw-acoes"><button class="btn sm" data-sw="reabrir" data-id="${p.id}">Reabrir</button><button class="x" data-sw="excluir" data-id="${p.id}" aria-label="Excluir">✕</button></td></tr>`).join('')
      : '<tr><td colspan="9" class="sw-vazio">Nenhuma posição encerrada ainda.</td></tr>';
    const realizado = concl.reduce((t, c) => t + (c.rBRL || 0), 0), invConcl = concl.reduce((t, c) => t + (c.invBRL || 0), 0);
    $('#sw-fechadas-tot').innerHTML = concl.length ? `<tr><td colspan="6">Total realizado</td><td class="num ${sinal(realizado)}">${invConcl ? pct(realizado / invConcl * 100) : '—'}</td><td class="num ${sinal(realizado)}">${moedaSinal(realizado)}</td><td></td></tr>` : '';

    // resultado geral
    const ganhos = concl.filter(c => c.rBRL > 0), perdas = concl.filter(c => c.rBRL < 0);
    const mediaG = ganhos.length ? ganhos.reduce((t, c) => t + c.rBRL, 0) / ganhos.length : null;
    const mediaP = perdas.length ? perdas.reduce((t, c) => t + c.rBRL, 0) / perdas.length : null;
    const aberto = abertas.length ? res : 0, total = realizado + aberto, base = invConcl + (abertas.length ? totInv : 0);
    const melhor = concl.length ? concl.reduce((a, b) => b.rBRL > a.rBRL ? b : a) : null, pior = concl.length ? concl.reduce((a, b) => b.rBRL < a.rBRL ? b : a) : null;
    const dur = concl.filter(c => c.d != null);
    const card = (rot, val, c, sub) => `<div class="metric"><div class="k">${rot}</div><div class="v ${c || ''}" style="font-size:22px">${val}</div>${sub ? `<div class="h">${sub}</div>` : ''}</div>`;
    const pl = (n, um, v) => n + ' ' + (n === 1 ? um : v);
    $('#sw-geral').innerHTML = concl.length || abertas.length ? `<div class="grid sw-geral">
      ${card('Resultado total', moedaSinal(total), sinal(total), base ? pct(total / base * 100) + ' sobre o capital usado' : '')}
      ${card('Realizado', moedaSinal(realizado), sinal(realizado), pl(concl.length, 'posição encerrada', 'posições encerradas'))}
      ${card('Em aberto', abertas.length ? moedaSinal(aberto) : '—', sinal(aberto), pl(abertas.length, 'posição aberta', 'posições abertas'))}
      ${card('Taxa de acerto', concl.length ? Math.round(ganhos.length / concl.length * 100) + '%' : '—', '', concl.length ? `${pl(ganhos.length, 'ganho', 'ganhos')} · ${pl(perdas.length, 'perda', 'perdas')}` : '')}
      ${card('Ganho médio', mediaG != null ? moedaSinal(mediaG) : '—', mediaG != null ? 'up' : '')}
      ${card('Perda média', mediaP != null ? moedaSinal(mediaP) : '—', mediaP != null ? 'down' : '', mediaG != null && mediaP != null ? 'payoff ' + (mediaG / Math.abs(mediaP)).toFixed(2).replace('.', ',') : '')}
      ${card('Melhor trade', melhor ? moedaSinal(melhor.rBRL) : '—', melhor ? sinal(melhor.rBRL) : '', melhor ? esc(melhor.p.ativo) + ' · ' + pct(melhor.rp) : '')}
      ${card('Pior trade', pior ? moedaSinal(pior.rBRL) : '—', pior ? sinal(pior.rBRL) : '', pior ? esc(pior.p.ativo) + ' · ' + pct(pior.rp) : '')}
      ${card('Tempo médio', dur.length ? Math.round(dur.reduce((t, c) => t + c.d, 0) / dur.length) + ' dias' : '—', '', 'por posição encerrada')}
    </div>` : '<p class="hint" style="margin:0">O resumo aparece quando você tiver posições abertas ou encerradas.</p>';

    // histórico
    const ev = [];
    todas.forEach(p => { ev.push({ data: p.data, tipo: 'Compra', p, preco: p.preco, ord: 0 }); if (p.fechado && p.dataVenda) ev.push({ data: p.dataVenda, tipo: 'Venda', p, preco: p.precoVenda, ord: 1 }); });
    ev.sort((a, b) => (b.data || '').localeCompare(a.data || '') || b.ord - a.ord);
    $('#sw-historico').innerHTML = ev.length ? ev.map(e => {
      const sit = e.tipo === 'Venda' ? `<span class="${sinal(e.p.precoVenda / e.p.preco - 1)}">${pct((e.p.precoVenda / e.p.preco - 1) * 100)}</span>` : e.p.fechado ? '<span class="dim">encerrada</span>' : '<span class="tag lime">aberta</span>';
      return `<tr><td class="mono">${dataBR(e.data)}</td><td><span class="tag ${e.tipo === 'Compra' ? 'up' : 'down'}">${e.tipo}</span></td><td><b class="sw-cod">${esc(e.p.ativo)}</b></td><td class="num">${qtdTxt(e.p.qtd)}</td><td class="num">${moeda(e.preco, e.p.moeda)}</td><td class="num">${moeda(e.preco * e.p.qtd, e.p.moeda)}</td><td class="num">${sit}</td></tr>`;
    }).join('') : '<tr><td colspan="7" class="sw-vazio">Nenhuma operação registrada.</td></tr>';
  }

  return {
    init(c) { ctx = c; assinar(); },
    mount(el) {
      montar(el); desenhar();
      off?.(); off = Q().on(desenhar);
      clearInterval(tick); tick = setInterval(() => { if (raiz?.isConnected) desenhar(); }, 5000);
    },
    unmount() { off?.(); off = null; clearInterval(tick); raiz = null; },
    totais, resumo, assinar
  };
})();
