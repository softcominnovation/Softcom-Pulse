# Problemas ativos — caso 105083

Implementação de 04/12/2026, revisada em 07/12/2026. Aguardar validação funcional do responsável antes de encerrar o caso.

## Comportamento

- O nome do problema continua com a tipografia e o espaçamento da lista. Clique, Enter ou Espaço abre **Detalhes do problema**.
- Os detalhes mostram descrição original, recurso, severidade, início, host técnico e nome amigável, VM/ID/hypervisor quando a associação é inequívoca, container e seu estado/healthcheck quando disponíveis, horários das leituras e IDs de evento/trigger do Zabbix.
- Ausência de associação é informada; não se deduz a VM por nomes parecidos. Estado do processo e healthcheck são campos diferentes: um container pausado pode conservar um healthcheck antigo.
- Um editor autenticado pode marcar **Ocultar do painel de Problemas Ativos**. A gravação é automática; durante o envio, o controle fica bloqueado. Erros conservam a seleção anterior e exibem uma mensagem no modal.
- A seção **Problemas ativos** em **Serviços** lista todos os problemas ativos, inclusive os **Ocultos no painel**. Abra o mesmo modal e desmarque a opção para restaurar.
- A preferência é compartilhada entre telas/usuários. O dashboard atual atualiza após salvar; outros dashboards recebem a alteração no próximo ciclo de atualização.
- O `/monitor` moderno e clássico/WebView respeitam a ocultação e oferecem detalhes somente para leitura. A edição exige a área autenticada e a permissão de editor existente.

## Limites e isolamento

A ocultação pertence à ocorrência, identificada por evento Zabbix e recurso. Uma queda futura com outro evento volta a aparecer. Não é exclusão nem reconhecimento no Zabbix. Quando a origem deixa de informar o problema ativo, ele sai naturalmente da listagem de ativos.

Não altera notificações, sons, bordas de incidente, webhooks, contagem total de problemas nos KPIs ou a ação **Descartar** das notificações. Não modifica zoom, altura de linhas, encaixe, rolagem ou configuração de painéis. O modal reutiliza o Dialog do app e, no clássico, o controlador de detalhes já existente.

## Persistência e API

- Usa `pulse_settings`, chave `problem_visibility:<id>`, valor `{ "hiddenFromDashboard": true }`. Desmarcar remove apenas essa preferência. Não há migration ou variável de ambiente nova.
- `PUT /api/monitoring/problems/:id/visibility`, body estrito `{ "hiddenFromDashboard": boolean }`, exige sessão de editor. Valida identidade da ocorrência atualmente coletada; ausência retorna 404 e evidência indisponível/desatualizada retorna 409. Banco indisponível retorna erro controlado e logs seguros pelo BFF.
- `GET /api/monitoring/problems` e equivalente público retornam todos os ativos, com `hiddenFromDashboard` e contexto opcional `origin`.
- O overview privado/público filtra apenas os dados dos blocos de problemas e a lista `overview.problems`; o snapshot original e os totais são preservados. A seleção dos renderers também respeita a marcação.
- Campos novos são opcionais, permitindo ler snapshots anteriores. IDs de evento/trigger começam a aparecer após uma coleta feita pelo worker atualizado. Dados de configuração, credenciais, IPs e payloads brutos não são acrescentados ao modal.

## Validação manual

1. Na raiz, com usuário editor, clique no nome de um problema. Confira host/VM/container e descrição original. Feche com Escape: o painel deve continuar na mesma posição e tamanho.
2. Abra novamente e marque **Ocultar do painel de Problemas Ativos**. O item deve sair do dashboard, preservando os demais.
3. Recarregue e confira que continua oculto. Abra **Serviços → Problemas ativos**: o item deve estar listado com **Oculto no painel**.
4. Abra o item em Serviços e desmarque. Volte à raiz: ele deve reaparecer. A mudança deve alcançar o `/monitor` aberto após a próxima atualização.
5. No `/monitor`, inclusive em iframe/WebView, abra os detalhes pelo nome: deve haver informações, mas nenhum controle de edição. Confira scroll interno, alinhamento e encaixe em seus zooms habituais.
6. Se puder simular em ambiente de teste, gere outro evento para o mesmo recurso: a nova ocorrência deve aparecer normalmente. Não precisa provocar falhas em produção para validar a interface.

## Verificações automatizadas

Cobertura adicionada para persistência/reconexão, ocultação/restauração, nova ocorrência, preservação do snapshot/totais, autorização, validação, falhas de gravação, contexto sem associação ambígua, escape do HTML, ciclo de interface raiz/Serviços, leitura pública e modal no iframe isolado.

Concluído em 04/12/2026:

- Build de produção, incluindo checagem TypeScript e empacotamento: aprovado. A tipagem do novo teste de geometria foi corrigida antes do build final.
- Lint: sem erros; permanece o aviso preexistente de `IconBrandWhatsapp` não utilizado em `monitoring-nav.tsx`.
- Unitários completos: 349/349 aprovados.
- Integração de configurações em PostgreSQL/Redis temporários: 54/54 aprovados, incluindo os dois casos novos de persistência/permissões.
- Componentes: 32/32 aprovados.
- E2E dirigido: 17 testes existentes de Serviços e 3 testes novos aprovados. A medição do caso novo compara coordenadas de layout, pois o foco do navegador pode rolar a página sem deslocar o painel no layout.
- Produção/iframe: teste existente de encaixe, rolagem e controles do monitor clássico aprovado; novo teste de detalhes em origem isolada aprovado, incluindo herança da fonte a 100%/200% e geometria após fechar o modal. Captura do modal inspecionada em `.cache/screenshots/active-problem-classic-dialog.png`.

Os testes completos de E2E/runtime do repositório não foram repetidos; foram executados os cenários acima. As verificações usaram dados e processos de teste, sem alterar preferências operacionais. A validação no APK físico e o aceite do responsável continuam pendentes. Sem commit, push ou deploy.

## Revisão e validação — 07/12/2026

Dois problemas foram reproduzidos e corrigidos durante a revisão:

- **Contexto de triggers com mais de um recurso/host:** o nome do container era extraído de todos os itens do trigger e podia aparecer nos detalhes de outro host. Agora a origem acompanha o vínculo exato entre item e recurso. O fallback sem vínculo só é usado quando existe um único host/recurso possível. A identidade do problema, sua severidade e a coleta permanecem iguais. O teste novo falhou antes e passou depois da correção.
- **Descrições extensas nos detalhes:** um identificador sem espaços ultrapassava a largura dos modais React e clássico. O cabeçalho do novo modal React quebra o texto e limita o resumo a três linhas; a descrição completa permanece no corpo rolável. No clássico, somente o parágrafo da descrição recebeu quebra de texto. A validação cobre telas de 320×568, acesso à opção de visibilidade e ausência de rolagem horizontal. Nenhuma regra de dimensionamento dos painéis, zoom ou rolagem do dashboard foi alterada.

A integração também passou a verificar todos os problemas ocultos simultaneamente: os blocos privados e públicos ficam vazios, Serviços conserva os ativos com a marcação e os totais/snapshot continuam intactos. A chamada pública de alteração é rejeitada; editor, visitante, leitura sem permissão, IDs inválidos, ocorrência ausente e evidência desatualizada seguem cobertos.

Validação desta revisão:

- `npm run build`: aprovado, incluindo TypeScript, a nova rota e o empacotamento do coletor.
- `npm run lint`: sem erros; permanece apenas o aviso preexistente de `IconBrandWhatsapp`.
- Unitários completos: **350/350**. Os **24 testes** de Zabbix/visibilidade foram repetidos após o ajuste final do renderer e passaram.
- Integração de configurações: **54/54**, em PostgreSQL/Redis temporários.
- Interface: **17 testes existentes de Serviços** aprovados e **6 testes da funcionalidade** aprovados na rodada final, incluindo ocultar/restaurar após recarga, falha de gravação, monitor somente leitura para visitante e editor logado e mensagens extensas nas duas rotas.
- Produção: **5/5** no pacote atualizado — detalhes clássicos em iframe opaco, Host preservado no túnel, encaixe/scroll/controles clássicos, coletor empacotado e monitor público com origens isoladas/storage bloqueado. A regressão de texto extenso falhou antes e passou após a correção; geometria preservada ao fechar o modal. Captura do modal clássico inspecionada novamente.
- `git diff --check`: sem erros.

O servidor da primeira execução de interface excedeu o prazo de inicialização; foi limpo somente o banco/cache temporário daquela execução. Na rodada seguinte, o ciclo completo de login, recarga e navegação esgotou o limite total de 30s durante a compilação inicial das rotas. Esse teste passou a ter 60s para o fluxo completo, mantendo os prazos e exigências das asserções; a execução final passou em 17,9s. Não houve relaxamento das verificações de layout.

Não foi repetida a suíte integral de E2E/runtime nem a suíte de componentes nesta revisão. APK físico e aceite funcional continuam pendentes. Sem migration, env nova, alteração de preferências reais, commit, push ou deploy.

### Conferência de permissões nas rotas públicas

A opção de ocultar/restaurar exige editor autenticado e rota privada. Em `/monitor` e `/monitor/servicos`, o modal abre normalmente para consultar detalhes, inclusive se o navegador já tiver uma sessão de editor, mas não renderiza controles de alteração. O monitor clássico também oferece apenas detalhes. A API de escrita continua protegida por sessão/permissão; a API pública rejeita escrita. Essa conferência não exigiu alteração no código de produção: foi ampliada a regressão de interface e repetidos, com sucesso, os testes de autorização e de detalhes no iframe clássico.
