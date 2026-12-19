# App de Treino Academia (Render)

Site do App de Treino Academia: login/cadastro, todos os grupos musculares
(95 exercícios), divisões ABC/ABCD/ABCDE/Push-Pull-Legs/Full Body e outras,
marcar séries, timer de descanso, busca, favoritos, exercício próprio,
histórico e perfil (masculino/feminino, nível, objetivo, divisão).

Sem dependências: `npm start` roda `index.js` (Node >= 18, usa a porta `PORT`).

Dados: contas/treinos/histórico em `data.json` (senha só como hash scrypt,
nunca vai para a planilha). Sincronização com a planilha do Google Sheets
(abas Contas/Treinos/Historico): se `GOOGLE_SERVICE_ACCOUNT_JSON` estiver nas
variáveis do Render e a planilha estiver compartilhada com o e-mail da conta
de serviço, grava direto. Sem isso, os registros ficam pendentes e podem ser
lidos em `/api/export?token=SYNC_TOKEN` para sincronizar por fora.

Atenção: no plano grátis do Render o disco é temporário — `data.json` pode
ser apagado em reinício/novo deploy. A planilha é a cópia durável.
