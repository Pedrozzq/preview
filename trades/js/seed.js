// Dados iniciais extraídos de "Trade 2026.xlsx". Usados só no primeiro acesso ou ao restaurar.
// Day Trade (aba B3): um registro por dia; "expr" guarda a soma das operações do dia, como na célula da planilha.
window.SEED = (() => {
  let n = 0;
  const id = () => 's' + (++n);
  const cdi = [0.0116, 0.0100, 0.0121, 0.0109, 0.0107, 0.0112, 0.0122, 0.0109, 0.0083, 0, 0, 0];
  const meses = {};
  for (let m = 1; m <= 12; m++) meses[m] = { capital: null, stopPct: 0.01, cdi: cdi[m - 1], calc: [0.005, 0.01] };

  const d = (ativo, expr, notas = '') => ({ ativo, expr: String(expr), notas });
  const dias = {
    '2026-02-10': d('XAUUSD', '-50-11-27-60-16-36-60', 'Depósito total de 88$ = 456 R$'),
    '2026-02-20': d('', '', 'Depósito 260'),
    '2026-02-21': d('', '', 'Saque 114'),
    '2026-02-22': d('', '', '(−146$)'),
    '2026-02-27': d('', '63.55+50.62'),
    '2026-03-03': d('', '', 'Depósito 123'),
    '2026-03-26': d('', '-7-13-6-35-6-16-40'),
    '2026-05-12': d('', '-80'),
    '2026-05-13': d('', '78.78'),
    '2026-06-16': d('', '-60-7'),
    '2026-06-22': d('BTC', '110.72'),
    '2026-07-03': d('', '-50-10-2'),
    '2026-07-04': d('', '55'),
    '2026-07-15': d('', '-36-5'),
    '2026-07-16': d('', '66.55'),
    '2026-07-23': d('', '-25'),
    '2026-07-27': d('', '18.55'),
    '2026-07-28': d('', '-25-5'),
    '2026-07-30': d('', '-22'),
    '2026-07-31': d('', '21.5'),
    '2026-08-06': d('ADA', '66+4-2-17-5-7-2-7'),
    '2026-08-12': d('ADA', '-2-3-6-4-4-12-2-2-6-2-5-1-3'),
    '2026-08-17': d('ADA', '-46-1-4-5-24-2-6-31-5-6'),
    '2026-08-19': d('ADA', '62+22'),
    '2026-08-22': d('ADA', '203'),
    '2026-08-27': d('ADA', '34+26.87+1.2-7.94+19.82+7.5+14.38+2.84-3-2-1-3'),
    '2026-08-30': d('ADA', '22.5+2.16+2.53+0.57+1.53+0.22+1.27-4.46-9.42'),
    '2026-09-02': d('ADA', '-6-2-6-2-2-4-5-3-4-10-9-5-1-21-3-1-6-3-4-2-8-3-11-2-2-14-2-1-9-22-7-6-3-20-1'),
    '2026-09-03': d('ADA', '69+53'),
    '2026-09-10': d('ADA', '-2-5-3-6+2+1+2'),
    '2026-09-12': d('ADA', '-11-17-1-2-2-4-5-2-3'),
    '2026-09-15': d('ADA', '16.5-10+9-5-24-14+11+2', 'ADA+'),
    '2026-09-23': d('ADA', '-13', 'Depósito 150$'),
    '2026-09-24': d('Pepperstone', '93'),
    '2026-09-25': d('XAUUSD', '24.6'),
    '2026-09-28': d('', '-17')
  };

  return {
    version: 2,
    config: {
      ano: 2026, moeda: '$',
      tradeReserv: 0, stopDiarioPct: 0.01, stopMensalPct: 0.07,
      selic: 0.145, metaPatrimonio: null, metaData: '',
      dolarManual: 5.14, ouroManual: 688, brapiToken: '',
      objetivo: 'Lançar o Panorama Mercados como produto pago funcional',
      patAtualizado: '2026-08-21', swingAtualizado: '2024-04-01'
    },
    meses, dias,
    tools: { risco: 250, dist: 200, pip: 0.01 },
    topbar: [{ ativo: 'BTC', fonte: 'binance', simbolo: 'BTCUSDT', moeda: 'USD' }],
    migr3: true, migr4: true, migr5: true, migr6: true,
    patrimonio: [
      { id: id(), nome: 'Day Trade', valor: 0, meta: 0, link: '' },
      { id: id(), nome: 'Reserva Financeira', valor: 0, meta: 0.40, link: '' },
      { id: id(), nome: 'Investimentos', valor: 0, meta: 0, link: '' },
      { id: id(), nome: "FII's", valor: 0, meta: 0.15, link: '' },
      { id: id(), nome: 'Dólar', valor: 0, meta: 0.15, link: 'usd', qtd: 0 },
      { id: id(), nome: 'Criptomoedas', valor: 0, meta: 0.10, link: '' },
      { id: id(), nome: 'Ouro (5g)', valor: 0, meta: 0.15, link: 'gold_g', qtd: 0 },
      { id: id(), nome: 'Brasilprev', valor: 0, meta: 0.05, link: '' }
    ],
    compras: [],
    swing: [],
    benchmarks: [
      { id: id(), nome: 'BlackRock', q1: -0.0925, q2: 0.1469, q3: null, q4: null, patrimonio: '4,74 trilhões' },
      { id: id(), nome: 'Buffett', q1: -0.0127, q2: 0.0796, q3: null, q4: null, patrimonio: '267 bilhões' },
      { id: id(), nome: 'Jim Simons', q1: -0.0458, q2: 0.3319, q3: null, q4: null, patrimonio: '67 bilhões' },
      { id: id(), nome: 'Steven Cohen', q1: -0.0255, q2: 0.3838, q3: null, q4: null, patrimonio: '36 bilhões' },
      { id: id(), nome: 'Ray Dalio', q1: -0.0644, q2: 0.3616, q3: null, q4: null, patrimonio: '21 bilhões' },
      { id: id(), nome: 'Bill Ackman', q1: -0.0898, q2: 0.0477, q3: null, q4: null, patrimonio: '12 bilhões' },
      { id: id(), nome: 'Howard Marks', q1: 0.1065, q2: 0.0767, q3: null, q4: null, patrimonio: '6,64 bilhões' },
      { id: id(), nome: 'George Soros', q1: -0.0834, q2: 0.0827, q3: null, q4: null, patrimonio: '5,7 bilhões' },
      { id: id(), nome: 'Fisher', q1: -0.0652, q2: 0.1425, q3: null, q4: null, patrimonio: '1 bilhão R$' },
      { id: id(), nome: 'Armor', q1: 0.0227, q2: 0.0438, q3: null, q4: null, patrimonio: '720 milhões R$' },
      { id: id(), nome: 'Arca', q1: 0.0248, q2: 0.0161, q3: null, q4: null, patrimonio: '1 bilhão R$' }
    ],
    indices: [
      { id: id(), nome: 'CDI', q1: 0.0337, q2: 0.0328, q3: 0.0314, q4: null },
      { id: id(), nome: 'IPCA', q1: 0.0191, q2: 0.0141, q3: null, q4: null },
      { id: id(), nome: 'Ibovespa', q1: 0.1595, q2: -0.0831, q3: null, q4: null },
      { id: id(), nome: 'S&P 500', q1: -0.0459, q2: 0.1451, q3: null, q4: null }
    ],
    historicoAnual: [
      { ano: 2022, resultado: 0 },
      { ano: 2023, resultado: 0 },
      { ano: 2024, resultado: 0 },
      { ano: 2025, resultado: 0 }
    ],
    divisoes: [
      { id: id(), titulo: 'Calculadora salário', valor: null, partes: [] },
      { id: id(), titulo: 'Calculadora lucro', valor: null, partes: [] }
    ],
    contas: []
  };
})();
