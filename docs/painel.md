# Painel para tablet

Acesse `/painel` com a sessão corporativa. O login retorna à aba escolhida. No cabeçalho ficam as abas, o relógio de Fortaleza e os controles de tema e tela cheia. Deslize a faixa de abas em telas menores.

## Monitoramento

O módulo consulta `GET /api/dashboard/overview?view=painel` no ritmo de `refreshAfterMs`, enquanto a página está visível. Essa visão autenticada usa a primeira tela habilitada e inclui disponibilidade e fluxo do Signal mesmo quando esses blocos estão ausentes da tela principal. O monitoramento segue montado ao trocar de aba, para manter seu indicador atualizado.

A primeira tela traz as seguintes seções logo abaixo do resumo e das áreas monitoradas.

- **Disponibilidade de serviços** mostra nome, tipo, disco, CPU e RAM na ordem dos blocos de disponibilidade. Itens presentes em mais de um bloco aparecem uma vez. As porcentagens têm barras de uso. Medições em bytes conservam a unidade de origem. Toque no nome para abrir os detalhes. Sondas e alvos Signal exibem o estado do serviço e um traço nas métricas de infraestrutura. Nos recursos Zabbix, a lista respeita as métricas habilitadas e a fonte de CPU e RAM escolhida para cada serviço.
- **Signal e aplicações em destaque** compartilham um cartão ao lado da disponibilidade de serviços. A primeira aba mostra o fluxo do Signal. As seguintes mostram, na ordem do cadastro, as aplicações marcadas com “Destacar no dashboard”. Cada aba fica em destaque por 5 segundos, com estado, uptime e os últimos 40 ciclos. Toque no nome para escolher uma aba, no controle de pausa para mantê-la na tela ou na seta para abrir os detalhes. Em telas estreitas, o cartão fica abaixo da lista.

- **Veredito:** o tom pior vence; a frase mostra as contagens de "críticos" e "em atenção". O verde ("Tudo certo") existe só aqui: o dashboard principal não pinta verde.
- **Dado velho nunca é verde.** Com o Zabbix velho (`stale`) ou com o poll falhando, o painel mantém a última leitura e mostra o estado como "não confirmado" (tracejado e cinza). O frescor mostra a idade de cada origem.
- **Áreas:** Aplicações, Recursos críticos, Problemas, ASGARD, Signal e VPS. Cada área abre no lugar a lista completa, com a faixa de presença de cada origem.
- **Folha de detalhe:** painel lateral a partir de 900 px e folha inferior (arrastável) abaixo disso.
- **Volta ao resumo:** sem toque por 2 min, fecha a folha e a área aberta e rola para o topo.
- **Sem dado:** valores ausentes mostram "—", nunca 0.

Limites próprios do painel (o app atual não tem): armazenamento ≥ 85 % em atenção e ≥ 95 % crítico; item mais antigo da fila do Signal > 60 s em atenção e > 120 s crítico; certificado com ≤ 15 dias em atenção e vencido crítico. Onde um desses limites decide o tom, a tela mostra "limite do painel".

## Produtos

Cadastro com nome (até 80), descrição opcional (até 400) e foto opcional, para exibir na vitrine. O limite é de 60 produtos.

- **Permissões:** qualquer colaborador autenticado vê a lista e a vitrine. Só editor (`PULSE_EDITOR_EMAILS`) vê "Novo produto" e o menu ⋯ (Editar/Excluir) e pode gravar.
- **Foto:** o navegador reduz a imagem para no máximo 1200 px no maior lado e envia em JPEG. O servidor aceita JPEG, PNG ou WebP de até 2 MiB, confere o tipo pelos bytes e guarda no PostgreSQL (`panel_product.photo`, bytea). Como o Bearer não vai em `<img src>`, a foto é baixada pelo cliente axios e exibida como object URL. Contrato: [BFF](bff.md#painel-pessoal-produtos).
- **Vitrine:** tela inteira, um produto por vez, na ordem do cadastro, com avanço automático, pausa e setas.

No modo demo (`PULSE_DEMO_MODE=1`), os produtos ficam em memória no processo, com três exemplos sem foto, e não tocam o banco.

## Monitores externos

Em **+ Monitor**, informe um nome, escolha um ícone ou emoji e cole o link. Para a aba inicial **TV do Signal**, toque em **Conectar monitor**. As configurações ficam no navegador e são separadas por conta. O link do painel usa apenas o identificador da aba. Ao editar, deixe o endereço em branco para conservar o link existente.

O monitor abre dentro da aba se o site permitir a exibição em iframe. **Abrir no navegador** permite acessar páginas que exigem navegação própria. Em produção, monitores HTTP usam essa opção.

## Código

| Parte | Local |
|---|---|
| Rota e shell | `app/painel/`, `components/painel/painel-app.tsx`, `components/painel/painel.css` |
| Monitoramento | `components/painel/monitor/`, `lib/painel/` |
| Produtos (UI) | `components/painel/products/`, `lib/client/painel-products.ts` |
| Produtos (API) | `app/api/painel/products/`, `lib/server/painel/`, `lib/config/panel-products.ts` |
| Banco | model `PanelProduct`, migration `20261203190000_panel_product` |
