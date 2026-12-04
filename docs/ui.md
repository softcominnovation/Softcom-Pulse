# Interface do dashboard

O sininho do cabeçalho abre a central de [notificações](notifications.md) em um Sheet Kobra. Histórico e leitura são compartilhados; apresentação pública permanece somente leitura. Avisos de eventos novos são temporários e sobrepostos, sem alterar a grade ou altura dos cards, inclusive em TV/fullscreen. Mute e volume zero silenciam também esses avisos. O bloco legado comentado e `showStatusBanner` permanecem preservados.

Storage acrescenta um contêiner em **Serviços → Storages**, com título e um painel por máquina, minicard com CPU/disco ocupado (%) e rodapé RX/TX da interface configurada na Disponibilidade, além do bloco `storage_summary` configurável por máquina. Serviços, painel grande, modal e prévia reutilizam `StoragePanel`; o minicard usa a mesma regra de disponibilidade. Os cabeçalhos dos painéis seguem nome **•** disponibilidade com `ServiceTitle`, conforme o guia Kobra. Não injeta blocos em telas existentes. Com Storage, layouts usam empacotamento por UUID e fallback explícito de rolagem; sem Storage, o layout anterior permanece. Novos fluxos seguem Kobra e sons centralizados. Uso e limites em [Storage](storage.md) e [Encaixe](overview-fit.md).

`/` é o dashboard autenticado. O shell mantém marca Pulse, relógio de Fortaleza, modo TV, tela cheia e saída da sessão. A navegação contém apenas rotas implementadas, com busca global, controles de tema e som. Não há sidebar no shell atual. O padrão visual e de construção é o [Design system Kobra](design-system.md), com contrato de [Sons da interface](interface-sounds.md). Dados operacionais vêm dos contratos do BFF; a vitrine do login, o inventário local de WhatsApp e o modo de demonstração têm limites próprios descritos no guia de design.

O [painel para tablet](painel.md) fica em `/painel` e usa a mesma sessão corporativa.

## Composição e dados

O browser usa o cliente axios autenticado para ler `GET /api/settings/presentation` e `GET /api/dashboard/overview?screenId=<uuid>`. Cada atualização da tela visível usa uma única leitura agregada de telemetria. Não consulta histórico, outros slides nem recursos individualmente. Contratos completos em [BFF](bff.md).

O documento `pulse_settings.dashboardPresentation` fornece ordem, telas habilitadas, blocos, larguras, layouts, `overviewGrid` e defaults. O renderer atende `summary`, `highlighted_resources`, `problems`, `asgard_summary`, `resource_card`, `host_inventory`, `container_inventory`, `uptime_list` e `signal_flow`. Respeita a ordem dos arrays; `standard`, `wide` e `full` ocupam respectivamente 4, 6 e 12 colunas de uma grade de 12 em overview e wall: três blocos padrão ou dois amplos por linha. Breakpoints menores reorganizam a grade até uma coluna sem remover conteúdo. Em overview, `overviewGrid: default` mantém o empilhamento atual; `split` reproduz a grade do protótipo: KPIs em cima e, abaixo, 2×2 com colunas `1.25fr | 1fr` — Disponibilidade | Problemas / ASGARD | Signal. Ao ativar o split, as fileiras de Disponibilidade passam a 2. No bloco Signal, Em fila, Rodando e Pendentes ficam em três colunas enquanto Banco e Redis não estiverem configurados para aparecer; quando estão, entram na mesma fileira, no tamanho dos KPIs, com o estado do container, o nome cadastrado em destaque e Banco ou Redis como tipo.

- Indicadores: até 4 cards do catálogo (`hosts`, `containers_running`, `containers_stopped`, `problems`, `jobs_waiting`), ordenáveis na apresentação. O padrão continua os quatro primeiros. **Jobs aguardando** soma outbox+inbox do primeiro Signal habilitado e mostra a idade do mais antigo; sem alvo, “—”.
- Recursos destacados (`highlighted_resources`): `visibleRows` 1 (padrão) ou 2 (até 8 cards). Cada bloco escolhe `selection: default` (destaques globais `dashboardEnabled`, com `criticalOnly`/ordenação) ou `selection: custom` (lista `cards` de até 8 refs `kind:uuid` — `resource` · `external_service` · `standalone_vps` · `signal_target`, na ordem salva). O overview resolve o painel **por bloco** (`data.cards`); a grade e as medidas dos minicards não mudam. Preferências de status/health/CPU/etc. dos recursos Zabbix seguem o cadastro. Campos opcionais ausentes mostram o motivo em vez de zero. Signal usa faixa de `state`, sem reutilizar `reason` da sonda.
- Problemas: severidade original decrescente e, dentro dela, mais recentes primeiro; texto do estado, host e horário. Lista com rolagem interna.
- Asgard: estado do hipervisor, CPU/RAM, armazenamento e tabela compacta de VMs. Métricas ficam no topo, VMs abaixo em área limitada com rolagem interna e contador/legenda no rodapé. A ação “Ver ASGARD” abre `/asgard?hostKey=<chave>` com capacidades dos storages, horários, vínculo ao Agent, uptime e a tabela completa reaproveitada. O resumo omite colunas secundárias; elas continuam acessíveis no detalhe, inclusive no celular.
- Signal · fluxo: status, jobs do knowledge (em fila / rodando / pendentes), faixa de uptime no lugar do gráfico de volume do protótipo, linhas do pipeline (outbox/inbox/dead letter) e link **Ver métricas** para `/servicos#signal` (em `/monitor`, o link vai para `/monitor/servicos#signal`). Sem inventar throughput de 30 min. O mesmo informativo vale na superfície pública; cadastro e vínculos ficam só para editor autenticado em Serviços.

Templates com nome técnico iniciado por `tpl` ficam fora da tabela/contagem de VMs e dos problemas vinculados a esses templates. Métricas e storages gerais do ASGARD continuam integrais. O painel de problemas usa a descrição humanizada fornecida pelo BFF, quando comprovada pela identidade, e conserva o original em title; formatos desconhecidos permanecem originais. O total de problemas acompanha as entradas exibidas. Consulta separada de templates, labels, papéis Worker/Manager e limites das capacidades estão em [Templates](templates.md). Seu editor visual pertence às configurações da fase 08.

`usePoll` usa `refreshAfterMs` do overview e agenda o próximo ciclo após a resposta. Cliques repetidos não criam requests sobrepostas. Troca de tela/revisão e desmontagem abortam o pedido antigo; respostas tardias não pintam outra tela. Erro conserva o último payload da mesma tela, mostra aviso persistente e um toast por sequência de falhas. Sem primeira resposta, mostra erro com retry, sem KPIs inventados. A configuração é relida a cada 60s e ao voltar à aba, também sem sobreposição. Seus erros conservam a última revisão válida, sem gravar defaults para encobri-los.

## Distribuição compacta

A composição inicial coloca indicadores em uma faixa inteira, serviços destacados em outra faixa inteira acima e ASGARD/problemas lado a lado. ASGARD não ocupa sozinho uma linha desktop. Ordem e larguras continuam vindo do documento salvo, sem reordenação forçada no renderer. Composições personalizadas são preservadas. Cards de destaque usam espaçamentos menores, sem remover métricas habilitadas. Ausência de destaque tem mensagem curta e não reserva uma faixa alta vazia.

A página usa a largura disponível, com margens de 14–42px. A composição inicial controla alturas em desktops a partir de 1201×740: listas rolam internamente, mantendo os painéis principais visíveis. O contrato para um componente novo nessa rota está em [Encaixe da rota principal](overview-fit.md). O resumo ASGARD usa tabela de altura base 160px, ajustada ao espaço do painel; novas VMs não aumentam sua altura. Conteúdo não é descartado. Altura reduzida, zoom e composições diferentes podem exigir rolagem da página. Tablet usa duas colunas quando legível; até 850px, empilha. Não se aplica scale/zoom para encolher a interface.

Nos destaques, “Evidência” expande os horários e a qualidade de cada métrica por clique, teclado ou toque; o acionador tem pelo menos 44px de altura em dispositivos de toque. Valores e estados desconhecidos/desatualizados continuam identificados no resumo. A faixa permite rolagem interna quando a quantidade de recursos ou de métricas excede o espaço disponível. Em notebooks, a moldura e textos decorativos são reduzidos para manter nome, estado e primeiras métricas imediatamente visíveis.

`/asgard` usa o mesmo shell autenticado, com inventário e históricos reais sob demanda. O BFF identifica o hipervisor efetivo; sem resolução única, a UI pede escolha. Sem VM na URL, exibe os indicadores, storages e histórico do host. Nomes de VMs abrem o detalhe por pai/VM/janela: título, quatro cards superiores, gráfico e métricas passam a ser da VM, sem painéis do ASGARD misturados. CPU/vCPUs, memória, armazenamento e containers individualizados do Agent ocupam os cards; sem Agent, o card correspondente informa indisponibilidade. Seletor e períodos ficam no painel do gráfico, com métricas complementares sem repetir o topo; linha ativa acompanha a URL. As abas Infraestrutura e Asgard & VMs são separadas e não entram automaticamente no player. `/hosts/[hostKey]` mostra a perspectiva Agent. Regras de navegação, gráficos, cache, métricas e testes em [Infraestrutura](infrastructure.md). Não há histórico por linha da tabela.

O contador informa VMs em execução com evidência atual, total operacional e quantidade sem estado atual. Templates não entram. Storages não são somados sem comprovação de independência; disco da VM só aparece se o contrato trouxer a métrica, identificado como perspectiva do hipervisor. Não equivale ao filesystem do Agent. Séries ilustrativas do protótipo não são reproduzidas.

## Apresentação

| Controle | Comportamento |
|---|---|
| 1 · Visão geral | Formato overview na tela atual; interrompe alternância |
| 2 · Tela completa | Formato wall na tela atual; interrompe alternância |
| 3 · Alternância / Alternar telas | Reproduz a sequência habilitada, usando o layout salvo de cada tela |
| Parar alternância | Interrompe na tela atual |
| Seletor, anterior e próxima | Escolhem uma tela e pausam a leitura automática |
| Continuar alternância | Retoma com intervalo completo |
| Modo TV / Sair do modo TV | Aumenta textos do conteúdo e reduz decoração; preserva controles e informações |
| Tela cheia / Sair da tela cheia | Fullscreen API no documentElement por gesto; evento fullscreenchange sincroniza a saída pelo navegador |

Overview/wall, TV e fullscreen são independentes e combináveis. Uma tela apta permanece estática; a alternância fica desabilitada com explicação. Duas ou três usam ordem e duração salvas, voltam à primeira e repetem. Falha ou ausência de telemetria não pula slide. Sem composição utilizável, apresenta erro de configuração com ação de recarga.

Atalhos: **T** para TV, **F** para fullscreen, **R** para alternar/parar. **Ctrl+Shift+K** abre a central de notificações; **Ctrl+K** continua a busca e não dispara com Shift ou Alt. Campos de edição, seletores, contenteditable, diálogos, teclas modificadoras e repetição automática não acionam T, F e R. Fullscreen recusado ou indisponível gera aviso; TV, conteúdo e player continuam utilizáveis.

Toque, rolagem ou foco no conteúdo pausam até Continuar. Aba oculta e diálogo aberto suspendem a contagem; ao voltarem, retomam com intervalo completo, salvo pausa de leitura/parada manual. A mudança de slide preserva o shell e fullscreen. Ao sair da rota, requests, temporizador e listeners são encerrados; TV e fullscreen são desfeitos.

Defaults de TV/autoStart valem na abertura. **`/monitor` inicia com Modo TV ligado**, mesmo quando o default compartilhado está desligado ou a configuração ainda não carregou. O botão **Sair do modo TV** e o atalho T continuam disponíveis; polling, chegada tardia da configuração e tentativas de recarga não desfazem a saída manual. Reabrir/recarregar a rota pública inicia em TV novamente. Isso não solicita fullscreen, não altera a configuração no banco e não liga TV nos detalhes públicos; a raiz autenticada continua seguindo `defaultTvMode`.

Depois da abertura, preferências locais não escrevem no PostgreSQL. Nova revisão é aplicada no limite do slide ou na retomada da leitura; aviso informa revisão pendente. Fora da reprodução, uma seleção manual pausada oferece “Aplicar configuração atualizada”. Tela removida/desabilitada é substituída imediatamente pela primeira apta, com aviso. Uma alteração remota nunca reinicia uma reprodução parada localmente.

### Exibição em iframe

O `/monitor` pode ser incorporado em outra origem, inclusive em iframe com origem isolada por `sandbox="allow-scripts"`. O dashboard usa as mesmas telas, dimensões, escala, alternância e Modo TV da navegação direta. As consultas públicas não dependem de cookies; suas permissões e o gate de host estão descritos no [BFF](bff.md). Não é necessário liberar as rotas privadas para incorporar o painel.

```html
<iframe
  src="https://pulse.softcomtecnologia.com/monitor"
  title="Softcom Pulse"
  sandbox="allow-scripts"
  style="width: 100%; height: 100vh; border: 0"
></iframe>
```

Usar a URL absoluta do ambiente desejado. Scripts precisam estar habilitados pelo iframe e pela página hospedeira. TV ajusta a interface e não solicita fullscreen automaticamente; a permissão de fullscreen do iframe só é necessária se essa ação for utilizada.

Se `localStorage` estiver bloqueado, o inventário WhatsApp conserva seu estado em memória e não interrompe os providers globais nem o carregamento do monitoramento. Tema e áudio mantêm seus fallbacks existentes; preferências locais sem persistência são perdidas ao recarregar. Mute, volume zero e a exigência de interação do navegador para desbloquear áudio continuam valendo.

Os testes de interface cobrem iframe entre origens e armazenamento bloqueado. O teste `public monitor supports isolated iframe origins and blocked storage in production`, em `tests/runtime/production.test.mjs`, verifica também a origem opaca e cookies indisponíveis contra o servidor standalone real. Esses cenários exigem build prévio; o servidor Next de desenvolvimento possui restrições próprias de origem dos assets e ferramentas de navegação que consultam cookies. A validação local não substitui o teste no navegador específico da TV.

## Entrada por inatividade

A configuração aplicada `idlePresentation` habilita um temporizador local somente no dashboard autenticado da raiz com tela utilizável. Padrão desligado, 5 minutos; faixa de 1–120 minutos. Eventos de ponteiro, toque, teclado, foco e rolagem reiniciam o período. Mudanças no DOM por relógio/telemetria/slides e polling da mesma configuração não contam como interação. Aba oculta e diálogos abertos suspendem; a retomada usa o período completo. Troca das opções efetivas reinicia a rotina; desativação, navegação e logout cancelam listeners, observação de diálogos, prazo e aviso.

Ao vencer, TV é ativado sem alterar a reprodução dos slides. Se `requestFullscreen=true`, tenta entrar uma vez; somente `document.fullscreenElement`/`fullscreenchange` comprovam fullscreen. Uma recusa apresenta um toast dispensável com ação explícita “Entrar em tela cheia”; não há retries a cada atualização nem entrada em um clique arbitrário. A Fullscreen API pode exigir ativação transitória por gesto, conforme [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen#security). A ativação automática aceita e a recusa são tratadas separadamente; um clique posterior usa a mesma API nativa dos controles.

Após a ativação, a rotina fica consumida até saída manual de TV/fullscreen ou mudança das opções. Interagir por si só mantém TV. Sair pelo botão, atalho ou Escape do fullscreen inicia um prazo novo e completo. Este cronômetro não é o da alternância de slides, não altera validade/coleta de evidências e não se aplica a prévias ou outras rotas.

A administração oferece **Como autorizar tela cheia automática** no painel Leitura no telão. O modal explica que a página interna do Chrome não adiciona sites comuns, mostra a origem atual e oferece um comando PowerShell para configurar a política no Windows. O comando inclui sempre `http://localhost:3000`, `https://dev-pulse.softcomtecnologia.com` e `https://pulse.softcomtecnologia.com`, preservando entradas existentes e sem duplicações. Origem exibida e verificação de permissão continuam referentes ao ambiente aberto; endereços adicionais não entram automaticamente no comando. Copiar não executa nem autoriza; o responsável aplica no usuário do telão com acesso administrativo, confere os três endereços em `chrome://policy` e verifica o estado no Pulse. Não usar link navegável para `chrome://settings`, prompt fictício ou clique simulado. Consulta sem suporte é distinta de permissão negada; falha de cópia seleciona o campo para cópia manual. A ajuda não grava preferências nem solicita fullscreen, acompanha mudanças/retorno à janela enquanto aberta e remove os listeners ao fechar. O temporizador da raiz permanece inalterado. Procedimento em [Administração](administration.md#ajuda-para-autorizar-no-chrome).

## Escala de leitura do telão

A marca atual é o componente `Brand`, com símbolo de pulso Tabler e cores neutras do tema. O shell usa 32px no modo normal e passa 42px em apresentação, com texto e espaçamento proporcionais pelos seletores de `dashboard.css`. Até 1200px, o CSS usa 45px; no dashboard balanceado acima de 1200px com altura entre 740 e 900px, usa 43px. A marca não recebe multiplicação cumulativa por TV e fullscreen; ao sair de ambos retorna ao modo normal. Não há preferência ou gravação de marca no banco. As medidas 37/57px do desenho anterior não são referência para novas telas.

`displayScalePercent` define 100%, 110%, 120% ou 125%, com default 110%, editável em `/admin/configuracoes`. A escala é aplicada apenas pelo shell da raiz quando `tvMode || isFullscreen`, sem multiplicação ao combinar os modos. Ao sair dos dois, retorna a 100%. Fullscreen acompanha `document.fullscreenElement`/`fullscreenchange`, inclusive saída pelo navegador; uma solicitação recusada não ativa a escala sozinha. F11/zoom externo do navegador não são tratados como fullscreen da aplicação.

A variável CSS `--dashboard-scale` coordena fontes, ícones, medidores, controles, espaçamentos e limites das listas. Não usa CSS `zoom`, `transform: scale`, alteração de fonte da raiz ou mudança do zoom do navegador. Fontes, paleta, raios e grade de 12 colunas são preservados: destaques em faixa inteira, dois blocos amplos ou três padrão por linha quando houver largura. O mínimo da grade ampliada impede que o rodapé se sobreponha aos painéis; quando faltar altura, admite rolagem da página e das listas, sem reduzir o percentual escolhido.

Outras rotas e diálogos não herdam a escala. A prévia administrativa tem escopo próprio, com seletor Normal/Telão, sem ampliar o formulário. A revisão aplicada pelo player atualiza a escala; revisão pendente, falha de leitura ou resposta cancelada não sobrescrevem a configuração em uso. Sair da rota desfaz TV/fullscreen e remove o escopo de tamanho.

## Qualidade e linguagem visual

Em `/admin/configuracoes`, a grade dos formulários alinha label/controle/ajuda entre colunas, com checkboxes avulsos na altura dos inputs e grupos de opções regulares. Ações de restauração ficam junto do campo e botões de salvamento no rodapé do painel; mobile reorganiza em coluna. “Salvar leitura do telão” grava modo TV, alternância válida e opções de leitura (escala, zoom e rolagem inicial do `/monitor`, faixa de status e inatividade) na apresentação compartilhada no banco, sem enviar rascunhos da composição das telas. Uma alternância inválida conserva a última configuração salva. A revisão confirmada é reutilizada no próximo salvamento; cancelar conserva o último telão salvo. O salvamento integral do rodapé continua disponível. Não há localStorage para essas preferências.

O visual atual usa tokens semânticos Kobra de `app/theme.css`, superfícies/efeitos de `app/kobra.css` e aliases `--pulse-*` de `app/globals.css`, nos temas claro e escuro. Ações, seleção e foco têm base neutra; estados usam success/warning/error/info acompanhados de texto. Usar as variantes de `components/ui`, sem restaurar cores hexadecimais do tema anterior. Gráficos e faixas ainda possuem paletas de domínio próprias, documentadas no [guia de design](design-system.md).

Fontes de sistema em `--font-ui` e `--font-numeric`, com números tabulares. Reutilizar `Brand`; o componente atual usa `IconActivityHeartbeat` de Tabler e nome neutro, com contraste conforme o tema. Componentes Kobra fornecem foco, relevo, movimento e atributos usados pelo áudio global. Tema e som são preferências locais; escala/inatividade da apresentação permanecem compartilhadas no PostgreSQL.

Status Docker e health são independentes. Em execução não significa saudável. Ausência de HEALTHCHECK comprovada é “Sem healthcheck”; ausência de evidência é “Desconhecido”, acompanhada do motivo quando informado. Ciclo falho/stale e `validUntil` vencido impedem pílula saudável. Valores antigos podem permanecer legíveis, identificados como desatualizados. O horário de coleta não substitui o da amostra.

Zero observado continua zero; null/missing/unsupported exibem ausência. Bytes usam unidades binárias, bits/s decimais, tempo ativo dias/horas/minutos. CPU acima de 100% preserva o valor numérico; somente a barra é limitada à largura disponível. Medidores SVG representam percentuais atuais válidos. Verde da série CPU, azul de RAM e âmbar de disco identificam a métrica, não um limiar de severidade. Não há sparkline sem série real, uPlot ou timeline sintética nesta tela.

## Responsividade e verificação

Grade, toolbar e botões quebram linha. Tabelas largas rolam internamente e recebem foco; o documento não exige rolagem horizontal. Alvos de toque têm pelo menos 44px. Foco permanece visível; seleção usa aria-pressed e navegação aria-current. Não há transição animada de slides; a preferência de movimento reduzido é respeitada pelos estilos globais. Legenda, atualização, pausa, seleção e saídas TV/fullscreen continuam alcançáveis no celular.

Testes de dashboard cobrem 320×568, 360×800, 390×844, 768×1024, 1024×768, 1366×768, 1920×1080, 2560×1440, 3440×1440 e 844×390; overview, wall e TV, toque, rolagem interna, zoom CSS de 200%, movimento reduzido e fullscreen em Chromium. Falhas, atrasos, revisões, leitura pausada, aba oculta, diálogo e logout também são exercitados. Duas/três apresentações são gravadas pelo BFF em PostgreSQL temporário, sem alterar a configuração do ambiente de desenvolvimento. O teste de fullscreen usa a saída pela API para verificar fullscreenchange; não substitui homologação de Escape físico em todos os navegadores/aparelhos.

Arquivos principais: `components/dashboard/dashboard.tsx`, `blocks.tsx`, `asgard-panel.tsx`, `asgard-details.tsx`, `resource-card.tsx`, `metrics.tsx`, `player-toolbar.tsx`, `display-controls.tsx`, `use-poll.ts` e `dashboard.css`; estado puro em `lib/dashboard/player.ts`, formatação em `lib/dashboard/format.ts`. Testes em `tests/dashboard.test.mjs` e `tests/e2e/dashboard.spec.ts`. Execução e isolamento em [Ambiente](environment.md).

Os editores `/admin/recursos` e `/admin/configuracoes` estão implementados, com opções v2 por bloco, prévia real, até três telas, revisão concorrente e templates. Regras, limites, acessibilidade e migração em [Administração](administration.md). Signal possui leitura operacional própria; WhatsApp possui a superfície local descrita no [guia de design](design-system.md), sem comprovação de integração Meta/Evolution por sua aparência. Uma nova integração exige contrato de dados próprio.

## Serviços, containers e alertas

`/servicos` usa a composição de tabela e diálogo do protótipo, com scroll vertical normal. O inventário agregado agrupa por host e distingue recursos individualizados de contadores totais do Docker. Nome/imagem, estado, health, CPU, memória, reinícios e evidência aparecem na tabela; “Mais dados” expande capacidades, rede e uptime. Não faz consulta por linha nem cria linhas a partir de totais. Campos ausentes não viram zero. O detalhe Agent reutiliza essa lista em “Containers do Agent”. Na superfície pública (`/monitor/servicos`), o inventário de containers some; Signal, recursos configurados e problemas permanecem. Em Infraestrutura/ASGARD autenticados, “Ver serviços” lista containers; em `/monitor`, o mesmo diálogo só mostra o nome da VM e aviso de login. A aba Recursos não aparece no menu público e `/monitor/recursos` redireciona para login.

O estado Docker cobre Em execução, Parado, Pausado, Reiniciando, Criado, Em remoção, Encerrado com falha e Sem estado atual. Health é independente: Saudável, Iniciando, Falha no healthcheck, Sem healthcheck ou Health desconhecido. Evidência vencida nunca mantém confirmação verde. Um container parado pode conservar health antigo saudável, sem alterar o estado Parado. Motivos unsupported/missing/stale ficam explícitos.

Cards de recursos configurados mantêm flags de presentation e abrem detalhes com fonte, identidade, evidência e métricas habilitadas. Configuração desabilitada é identificada; alvo ausente ou ambíguo conserva o nome e explica a resolução. Criticidade afetada realça o card sem habilitar métrica oculta. Não há CRUD ou ação operacional nesta vista.

Histórico carrega ao abrir um detalhe resolvido e ao trocar 1h/24h/7d, sem polling periódico. CPU/RAM/rede e outras métricas habilitadas usam uPlot, separadas por unidade. Health/status usam barras SVG com texto, intervalo e evidência acessíveis por toque e controle de teclado. Unknown/lacunas permanecem neutros, not_configured não é sucesso; stopped é vermelho na trilha de estado. Erro preserva a leitura da mesma seleção e oferece retry. Não há histórico automático nos cards do dashboard nem na lista de containers.

Problemas usam um helper compartilhado de seis severidades: Não classificado, Informação, Atenção, Média, Alta e Desastre. Mantêm severidade original, descrição e horário, ordenados por severidade e início. A vista completa oferece a descrição original expandida quando houver texto humanizado. Não executa acknowledgement, encerramento ou notificação externa.

O bloco `container_inventory` é elegível no catálogo/overview/player, com lista atual e scroll interno. Não altera as telas salvas nem adiciona `/servicos` à alternância. A faixa de destaques e os painéis compactos ASGARD/problemas permanecem no lugar.

## Modal de workloads por VM

Cada linha das tabelas detalhadas do ASGARD e da VM possui “Ver serviços”, com nome acessível “Serviços e containers de <VM>” e alvo de 44px. Abre a VM daquela linha sem mudar URL, gráfico ou seleção. O nome continua link independente. A tabela compacta da raiz não recebe essa ação adicional.

O modal chama apenas o wrapper por pai/VM documentado no [BFF](bff.md). Valida a identidade retornada e apresenta ausência de vínculo, host indisponível, ausência de snapshot e descoberta vazia como situações distintas. Serviços resolvidos são labels junto do container, inclusive desabilitados; configurações ausentes/ambíguas ficam em seção própria. Não inventa systemd, stacks ou réplicas desejadas.

Atualização segue refreshAfterMs somente enquanto aberto e visível, sem sobreposição. Fechar/trocar/navegar/desmontar cancela pedidos e timers; respostas antigas não aparecem em outra VM. Falha mantém somente o resultado da mesma identidade, com aviso persistente, retry e toast não repetido por ciclo. Atualização não recria expansões nem redefine foco/scroll.

Diálogos Radix mantêm foco contido, Escape e retorno ao acionador; se a linha deixou de existir, o foco retorna à região estável da tabela. Cabeçalho/fechar permanecem fora do corpo rolável. O detalhe com gráfico pode ter 920px; o inventário de workloads, 1240px, ambos limitados ao espaço disponível por percentuais, inclusive com zoom CSS de 200%. São extensões de largura para dados reais; cores, bordas, tipografia, paddings e hierarquia usam o componente `Dialog` atual e seus estilos Kobra. Tabelas possuem rolagem interna e todas as ações continuam acessíveis no celular. A matriz de Serviços/modais foi verificada de 320px a 1920px, incluindo tablet, paisagem, toque e teclado; homologação física adicional permanece separada.

Implementação em `components/services`, com estados/rótulos em `lib/services/presentation.ts`, wrapper em `lib/server/monitoring/vm-workloads.ts` e testes em `tests/e2e/services.spec.ts` e na integração de configuração. Nenhuma migration, alteração de credenciais ou escrita externa é necessária.

## Alertas e exibição da VM

O editor compartilhado em ASGARD/VMs e Signal configura limites do Agent, volumes monitorados e os dois medidores do minicard. Revisões impedem sobrescrever mudanças de outra tela. O [guia de alertas das VMs](vm-agent-alerts.md) detalha os controles, fontes, política, simulação demo e condições sem leitura.

Em **Serviços → Signal → Serviços do cluster**, **Adicionar serviço** abre um diálogo Kobra, com campos em duas colunas quando há espaço e corpo rolável no celular. Adicionar/Cancelar permanecem no rodapé visível. Fechar preserva o rascunho; erro/conflito também; sucesso fecha, limpa e atualiza a lista. Catálogo, prefixo, métricas, criticidade, revisões e API continuam os mesmos. Os controles dos serviços já cadastrados permanecem nos respectivos cards.

Storage e o alvo Signal possuem botão próprio para **Notificações deste serviço**, separado da configuração do cadastro. Exceções abrem em modal também nos demais editores; a política geral continua em Configurações. Não expandir a longa política dentro de outro formulário nem fazer o card crescer. Rascunhos das notificações ficam fora do portal e o foco retorna ao acionador ao fechar.

O modal de notificações do Storage separa **Alerta de disco** de **Entrega e sons** em abas Kobra, evitando acumular os dois formulários na mesma rolagem. Ativação e limite ficam na primeira aba; nome, apresentação, criticidade, volumes e rede continuam em Editar configuração. Estado fora do portal preserva ambos os rascunhos; cada salvamento usa a revisão e o endpoint já existentes da sua configuração.

## Apresentação compatível do monitor público

A entrada `/monitor` também dispõe de HTML/CSS/scripts clássicos para TVs e iframes restritos. Seleção, funcionalidades atuais, composição nativa, rolagem, notificações e limites estão em [Compatibilidade do monitor](monitor-compatibility.md). O aplicativo React e suas telas administrativas permanecem com os componentes e regras atuais.

Em Configurações → Leitura no telão, **Zoom inicial do /monitor (%)** aceita 50–150%, com padrão 100 e salvamento compartilhado. Somente `/monitor` usa essa proporção e mantém a escala TV em 100%; o campo de tamanho do telão continua atendendo às outras rotas. No clássico, mute e ajustes ficam compactos no header, com volume e teste no modal “Sons da interface”.

Na mesma seção, **Iniciar rolagem automática no /monitor** define o estado inicial compartilhado, ligado por padrão. Marcar inicia os painéis roláveis mesmo em TVs com movimento reduzido; desmarcar inicia pausado. **Salvar leitura do telão** e **Salvar apresentação** gravam a escolha no PostgreSQL com revisão. O botão **Rolagem** permanece temporário: muda somente a sessão, e a recarga volta ao valor salvo. Não afeta rolagem privada, layout, outras animações ou áudio e não exige configuração adicional no APK.
