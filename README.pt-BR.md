<p align="right"><a href="README.md">English</a> | <strong>Português (BR)</strong></p>

<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" height="96" alt="Ícone do SnaitySoft Polls">
</p>

<h1 align="center">SnaitySoft Polls</h1>

<p align="center">
App desktop (Windows/macOS/Linux) para rodar enquetes e sorteios pelo chat na Twitch, YouTube
e Kick simultaneamente — feito com <a href="https://tauri.app">Tauri v2</a> + <a href="https://nextjs.org">Next.js</a>.
Os espectadores votam ou participam digitando no chat, e o resultado aparece ao vivo num
overlay de browser-source do <a href="https://obsproject.com">OBS</a>.
</p>

<p align="center">
  <a href="https://github.com/SnaitySoft/SnaitySoft-Polls/releases/latest">
    <img src="https://img.shields.io/github/v/release/SnaitySoft/SnaitySoft-Polls?style=for-the-badge&logo=github&label=Download&color=6d28d9" alt="Baixar a última versão">
  </a>
</p>

## Instalação

Baixe o instalador mais recente pro seu sistema operacional na
**[página de Releases](https://github.com/SnaitySoft/SnaitySoft-Polls/releases)** — builds de
Windows, macOS e Linux são publicados automaticamente a cada versão.

## Capturas de tela

| Criar e gerenciar polls | Conexões de chat | Configurações |
|---|---|---|
| ![Tela de criação de poll](docs/screenshots/nova-poll.png) | ![Tela de conexões de chat](docs/screenshots/conexoes.png) | ![Tela de configurações](docs/screenshots/configuracoes.png) |

## Como usar

1. **Conecte uma conta de chat** — abra **Conexões** e conecte uma conta de bot da Twitch e/ou
   da Kick (login via OAuth), ou cole a URL da sua live pro YouTube (sem precisar logar).
2. **Crie uma poll** — em **Nova Poll**, digite uma pergunta, adicione de 2 a 10 opções, escolha
   uma duração (ou uma personalizada) e, se quiser, ative votos únicos por espectador.
3. **Adicione o overlay no OBS** — copie a URL do overlay que aparece na barra lateral
   (`http://localhost:9898`) e adicione como um Browser Source no OBS; ele atualiza ao vivo via
   WebSocket, sem precisar dar refresh.
4. **Inicie a poll** — o espectador vota no chat pelo número, pela letra ou pelo próprio texto
   da opção; o placar ao vivo aparece tanto na prévia do app quanto no overlay do OBS.
5. **Deixe encerrar** — automaticamente quando o tempo acabar, ou encerre antes pelo app. Salve
   perguntas que você usa com frequência como modelos em **Minhas Polls**, e todo resultado
   passado fica guardado no **Histórico**.

### Fazendo um sorteio

1. **Adicione o overlay de sorteio no OBS** — é um Browser Source separado:
   `http://localhost:9898/?view=roulette` (dá pra copiar pela barra lateral também).
2. **Escolha o modo** em **Sorteio**:
   - **Sorteio no Chat** — defina uma palavra-chave (ex.: `!sorteio`) e por quantos minutos as
     inscrições ficam abertas, e inicie. Quem digitar a palavra em qualquer plataforma conectada
     entra no sorteio. O vencedor é sorteado sozinho quando o tempo acaba, ou você pode encerrar
     antes.
   - **Sorteio de Lista** — cole um item por linha e sorteie.
3. **Personalize** (opcional) em **Personalizar sorteio**: layout, tamanho, duração da
   animação, cartão do vencedor, som e título do overlay.
4. Salve as configurações que você repete em **Sorteios salvos**. Todo sorteio fica guardado no
   **Histórico de sorteios**.

## Funcionalidades

- **Votação multiplataforma pelo chat** — Twitch, YouTube e Kick ao mesmo tempo. O espectador
  vota pelo número (`1`, `2`, ...), pela letra (`a`, `b`, ...) ou pelo próprio texto da opção.
- **Overlay para OBS** — uma URL de browser-source (`http://localhost:9898`) que mostra a poll
  ao vivo com o tempo restante e atualiza em tempo real via WebSocket, sem precisar dar refresh manualmente.
- **Votos únicos** — opção por poll pra contar no máximo um voto por espectador por plataforma.
- **Modelos e histórico** — salve uma poll pra relançar depois, e toda poll encerrada fica
  guardada com o resultado final.
- **Limpeza automática** — some com a prévia e o overlay sozinho um tempo configurável depois
  que a poll encerra.
- **Anúncios no chat** — opcionalmente avisa no chat quando uma poll ou sorteio no chat começa
  e termina (Twitch e Kick; veja [Integrações por plataforma](#integrações-por-plataforma) pra
  entender por que o YouTube não posta).
- **Sorteios** — sorteie alguém do chat (inscrição por palavra-chave com tempo) ou um item de
  uma lista. O overlay mostra uma lista que vai desacelerando até parar no vencedor, com ícones
  das plataformas, efeitos sonoros, três layouts e título personalizado.
- **Inscrições justas** — uma inscrição por conta em cada plataforma. Escolha uma chance por
  conta ou mais chances pra quem manda mais mensagens e, se quiser, dê 2×, 3× ou 5× de chance
  pra inscritos/membros.
- **Sorteios salvos e histórico** — recarregue uma lista ou configuração de chat pelo nome e
  veja todo sorteio anterior com o vencedor e os participantes.
- **Português e inglês** — detecta o idioma do sistema no primeiro uso, e dá pra trocar a
  qualquer momento em Configurações.

## Stack técnica

Rust + [Tauri v2](https://tauri.app) + [Axum](https://github.com/tokio-rs/axum) no backend,
Next.js (static export) + React + Zustand + Tailwind CSS no frontend. Detalhamento completo em
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (em inglês).

## Desenvolvimento

Quer rodar a partir do código-fonte ou contribuir com alguma mudança? Configuração, credenciais
OAuth, geração de build de release e o processo de CI estão todos em
**[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**; o fluxo de contribuição e convenções de código
estão em **[docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)** (ambos em inglês).

## Integrações por plataforma

Twitch e Kick se conectam via conta de bot e conseguem postar anúncios no chat. O YouTube é
**somente leitura** — sem login, só colando a URL da live — por isso não posta os anúncios de
início/fim que os outros dois conseguem. Quem assiste pelo YouTube ainda vota e participa dos
sorteios normalmente. Cada plataforma exigiu uma abordagem diferente, às
vezes não-oficial, por baixo dos panos; a justificativa completa e os trade-offs estão em
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#platform-integrations) (em inglês).

## Licença

MIT — veja [LICENSE](LICENSE).
