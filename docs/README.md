# Documentação do aplicativo

## Construção da interface

Antes de criar ou alterar telas, ler o [Design system Kobra do Pulse](design-system.md) e o contrato de [Sons da interface](interface-sounds.md). Eles documentam o padrão atual incorporado em `develop`: temas claro/escuro, tokens, componentes, marca, movimento, feedback e áudio. Usar os componentes locais e a composição da aplicação atual como referência para novas funcionalidades.

| Documento | Uso |
|---|---|
| [Design system](design-system.md) | Paleta, tema, tipografia, componentes, formulários e padrões para futuras telas |
| [Sons da interface](interface-sounds.md) | Disparos automáticos, preferências, eventos, toasts e exemplos |
| [Interface](ui.md) | Dashboard, apresentação, navegação, escalas, modais e estados de leitura |
| [Encaixe da raiz](overview-fit.md) | Altura, grade e rolagem interna dos blocos do dashboard |
| [Minicards](availability-cards.md) | Composição, dimensões e estados da Disponibilidade de Serviços |
| [Administração](administration.md) | Configuração, edição, revisão e prévias |
| [Alertas de VMs](vm-agent-alerts.md) | Limites de CPU/RAM/disco do Agent, seleção de volumes e pares dos minicards |
| [Infraestrutura](infrastructure.md) | Navegação e dados de host, VM e histórico |
| [Problemas ativos](active-problems.md) | Detalhes da origem, ocultação por ocorrência no dashboard e restauração em Serviços |
| [Templates](templates.md) | Identidade, capacidades e preferências de templates |
| [Storages](storage.md) | Classificação por tag, capacidade, alertas de disco, configuração, cards e leitura pública |

## Dados e operação

| Documento | Uso |
|---|---|
| [Autenticação](authentication.md) | Sessão corporativa, login, proteção e renovação |
| [BFF](bff.md) | Contratos de leitura e configuração |
| [Notificações](notifications.md) | Histórico/leitura compartilhados, política por serviço, avisos e sons |
| [Workers](workers.md) | Processos, coleta, persistência e isolamento de falhas |
| [Zabbix](zabbix.md) | Escopo, descoberta, normalização e histórico |
| [Ambiente](environment.md) | Instalação, variáveis, verificação e publicação |
| [Build e imagem](build-release.md) | Pacote mínimo completo, cache, arquiteturas nativas, testes paralelos e publicação protegida |

A revisão documental de 27/10/2026 descreve a atualização Kobra e corrige instruções visuais anteriores. As evidências históricas de testes nos documentos de domínio não significam que foram executadas novamente nessa revisão.
