# Guia do PR Navigator

Como instalar, usar e publicar a extensão. A referência completa, com limites e desempenho, está no [README](../README.md), em inglês.

- [Instalar](#instalar)
- [Revisar seu primeiro PR](#revisar-seu-primeiro-pr)
- [A tela da revisão](#a-tela-da-revisão)
- [Navegar pelo código](#navegar-pelo-código)
- [Comentar e enviar a revisão](#comentar-e-enviar-a-revisão)
- [Resolver conflitos](#resolver-conflitos)
- [Voltar ao projeto, atualizar e finalizar](#voltar-ao-projeto-atualizar-e-finalizar)
- [Linguagens](#linguagens)
- [Quando algo não funciona](#quando-algo-não-funciona)
- [Publicar no Marketplace](#publicar-no-marketplace)
- [Conferir uma mudança antes de publicar](#conferir-uma-mudança-antes-de-publicar)

## Instalar

Você precisa do VS Code 1.148 ou mais novo, do Git, do Node.js 22 ou mais novo (só para gerar o pacote) e de um clone local do repositório que vai revisar.

Na pasta deste projeto:

```sh
npm ci
npm run package
code --install-extension pr-navigator-0.1.0.vsix
```

Se preferir, em vez do último comando, abra a paleta do VS Code (`Cmd+Shift+P` ou `Ctrl+Shift+P`), escolha **Extensions: Install from VSIX...** e selecione o arquivo.

Para trocar por uma versão que você acabou de gerar, repita os dois últimos comandos e recarregue a janela com **Developer: Reload Window**. Se o número da versão não mudou, acrescente `--force` ao último.

### Se você usava o "PR Reviewer"

É a mesma extensão, com nome novo, mas o VS Code a trata como outra. Finalize as revisões abertas na antiga e desinstale-a, na aba de extensões ou com:

```sh
code --uninstall-extension andreassisrg.pr-reviewer
```

## Revisar seu primeiro PR

1. Abra no VS Code a pasta do seu clone.
2. Clique no ícone **PR Navigator** na barra lateral e depois em **Sign In**. O próprio VS Code faz o login no GitHub.
3. Escolha um PR na lista. Ela separa os que esperam sua revisão, os que você criou e todos os abertos. Para abrir pelo número, inclusive um PR já fechado, use **PR Navigator: Open Pull Request for Review...** na paleta.
4. A revisão abre nesta mesma janela, no lugar do projeto: a versão antiga à esquerda e a do PR à direita. Verde é o que entrou, vermelho é o que saiu.
5. Um aviso diz que a navegação está desligada, porque a janela ainda não é confiável. Se você confia no autor, clique em **Manage Workspace Trust** e depois em **Trust**.

> **Por que ele pergunta?** O PR é código de outra pessoa. Para navegar, as extensões de linguagem precisam analisá-lo, e algumas executam partes dele, como os scripts do Gradle. Ler e comentar funciona sem confiar.

### Vários repositórios na mesma pasta

Se você abre uma pasta que não é um repositório, mas guarda vários dentro dela, não precisa abrir cada um:

1. No explorador de arquivos, clique com o botão direito na pasta de um dos repositórios.
2. Escolha **Abrir no PR Navigator** (**Open in PR Navigator**, se o seu VS Code estiver em inglês).

A lista passa a mostrar os PRs desse repositório, com o nome dele no título, e a pasta continua aberta. Para trocar, faça o mesmo em outro. A escolha fica guardada, inclusive ao voltar de uma revisão.

O item aparece só em repositórios, até três níveis abaixo da pasta aberta.

### O que acontece com a janela

Trocar de projeto recarrega a janela. Se houver terminal em uso, depuração ou arquivo não salvo, a extensão avisa antes e oferece abrir a revisão em uma janela nova.

Seu clone, sua branch e suas mudanças não são alterados. A revisão usa uma cópia separada, só de leitura.

## A tela da revisão

A barra lateral fica só com os arquivos. O resto está na barra de status, embaixo:

| Item | O que mostra | Ao clicar |
|---|---|---|
| `#243 Open` | número e estado do PR | abre uma página com título, autor, branches, verificações, descrição e o link do GitHub |
| `Ready to merge`, `Conflicts`, `Review required`... | se o PR pode ser integrado, e o que falta | abre a mesma página |
| `2 failed`, `3 pending`... | verificações (CI), quando existem | lista cada uma |
| `12/30` | arquivos que você já viu | vai para a lista de arquivos |
| `Submit Review` | rascunhos à espera de envio | envia a revisão |

A extensão mostra o estado do merge, mas não faz o merge do PR. Isso continua no GitHub.

### Marcar arquivos como vistos

Marque a caixa ao lado do arquivo, ou use o ícone de olho no topo do editor. O nome do arquivo fica acinzentado na lista e a contagem avança. É a mesma marca "Viewed" do GitHub: o que você marca aqui aparece lá, e o contrário também. Quando um arquivo muda, o próprio GitHub tira a marca.

## Navegar pelo código

Funciona dos dois lados, com os atalhos de sempre:

| O que fazer | macOS | Windows e Linux |
|---|---|---|
| Ir para a definição | `F12` ou `Cmd`+clique | `F12` ou `Ctrl`+clique |
| Ir para a implementação | `Cmd+F12` | `Ctrl+F12` |
| Ver as referências | `Shift+F12` | `Shift+F12` |
| Voltar | `Ctrl+-` | `Alt+←` (no Linux, `Ctrl+Alt+-`) |

A busca acontece no lado em que está o cursor, e o destino abre comparado com o outro lado:

- O código existe nos dois lados: você vê as duas versões.
- Só existe no lado novo: o lado antigo fica vazio.
- Só existe no lado antigo: o lado novo fica vazio.
- É de uma biblioteca: abre como um arquivo comum.

Na lista de arquivos, verde é adicionado, vermelho é apagado, amarelo é modificado e azul é renomeado. As setas no topo dela passam para o próximo arquivo ou o anterior.

Se o projeto usa pacotes de JavaScript, TypeScript ou Python e o seu clone não tem os mesmos instalados, a extensão oferece instalá-los só para a revisão. Ela mostra os comandos antes e avisa que podem executar código do PR. Para rever essa pergunta, use **PR Navigator: Install Dependencies...**.

## Comentar e enviar a revisão

1. Clique no **+** ao lado do número da linha. Para comentar várias linhas, selecione-as antes.
2. Escreva e escolha:
   - **Start Review** guarda o comentário como rascunho no GitHub. Ninguém o vê até você enviar a revisão.
   - **Add Comment** publica na hora.
   - **Add to Review** aparece no lugar dos dois quando você já tem uma revisão em rascunho.
3. Para terminar, use **PR Navigator: Submit Review...**, que também está na barra de status. Escolha aprovar, pedir mudanças ou só comentar.

Você também pode responder, resolver e reabrir conversas. No seu próprio PR, o GitHub só deixa comentar.

> **Cuidado:** texto que você digitou e não enviou se perde se a janela for fechada diretamente. **Finish Review** e **Back to Project** avisam antes.

## Resolver conflitos

Quando o PR conflita com a branch de destino, aparece a seção **Conflicts** acima dos arquivos. Ela só permite resolver se a sua conta pode enviar commits para a branch do PR.

1. Clique em **Resolve Conflicts**. A extensão junta as duas branches em uma área separada, sem tocar no seu clone.
2. Clique em cada arquivo. Nos de texto abre o editor de merge do VS Code: o PR à esquerda, a branch de destino à direita e o resultado embaixo, que você pode editar.
3. Quando o resultado estiver bom, clique no **✓** no topo do editor (**Mark as Resolved**). O próximo arquivo abre sozinho.
4. Nos arquivos binários, ou apagados em um dos lados, você escolhe qual versão fica.
5. Com todos resolvidos, clique em **Commit and Push...**. A confirmação mostra o repositório e a branch. **Nada sai do seu computador antes de você confirmar.**

O envio acrescenta um commit de merge à branch do PR, com o nome e o e-mail do seu Git. Nenhum commit existente é alterado. Se alguém enviar algo antes de você, o GitHub recusa e a extensão pede para atualizar a revisão.

Precisa do Git 2.38 ou mais novo. Conflitos entre arquivos movidos, pastas ou submódulos precisam ser resolvidos no seu clone. O commit não é assinado e não roda os hooks do seu repositório.

## Voltar ao projeto, atualizar e finalizar

- **Back to Project**, o ícone de casa no topo da lista de arquivos, volta ao projeto e guarda a revisão para depois. Os ícones aparecem ao passar o mouse.
- **PR Navigator: Finish Review** apaga a cópia usada na revisão e volta ao projeto, com a lista de PRs.
- **PR Navigator: Update Review** traz os commits novos. A extensão avisa quando eles existem, e nada muda até você aceitar.
- **Reviews on This Computer**, na janela do seu projeto, lista as revisões guardadas. Clique em uma para continuar, ou remova as de PRs já fechados.

## Linguagens

As linguagens da tabela somam cerca de 98% do índice [PYPL](https://pypl.github.io/PYPL.html) de dezembro de 2026, que mede buscas por tutoriais no mundo todo. Ele não inclui HTML, CSS nem SQL.

A navegação vem da extensão de cada linguagem, a mesma que você usa no dia a dia. Quando ela falta, o PR Navigator oferece mostrá-la ao não encontrar um resultado.

| Linguagem | Extensão | Precisa ter instalado | Definição | Referências | Implementação |
|---|---|---|---|---|---|
| TypeScript | já vem no VS Code | - | sim | sim | sim |
| JavaScript | já vem no VS Code | - | sim | sim | - |
| Python | [`ms-python.python`](https://marketplace.visualstudio.com/items?itemName=ms-python.python) + [`ms-python.vscode-pylance`](https://marketplace.visualstudio.com/items?itemName=ms-python.vscode-pylance) | - | sim | sim | sim |
| Java | [`redhat.java`](https://marketplace.visualstudio.com/items?itemName=redhat.java) | - | sim | sim | sim |
| Go | [`golang.go`](https://marketplace.visualstudio.com/items?itemName=golang.go) | `gopls` | sim | sim | sim |
| C, C++ | [`ms-vscode.cpptools`](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools) | - | sim | sim | - |
| Objective-C | [`llvm-vs-code-extensions.vscode-clangd`](https://marketplace.visualstudio.com/items?itemName=llvm-vs-code-extensions.vscode-clangd) | `clangd` | sim | ⁴ | - |
| C# | [`ms-dotnettools.csharp`](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) | .NET SDK | sim | sim | sim |
| PHP | [`bmewburn.vscode-intelephense-client`](https://marketplace.visualstudio.com/items?itemName=bmewburn.vscode-intelephense-client) | - | sim | sim | ¹ |
| Ruby | [`Shopify.ruby-lsp`](https://marketplace.visualstudio.com/items?itemName=Shopify.ruby-lsp) | Ruby 3 ² | sim | sim | - |
| Rust | [`rust-lang.rust-analyzer`](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer) | Rust | sim | sim | sim |
| Kotlin | [`JetBrains.kotlin-server`](https://marketplace.visualstudio.com/items?itemName=JetBrains.kotlin-server) | Java | sim | sim | sim |
| Swift | [`swiftlang.swift-vscode`](https://marketplace.visualstudio.com/items?itemName=swiftlang.swift-vscode) | Swift | sim | sim | sim |
| Dart | [`Dart-Code.dart-code`](https://marketplace.visualstudio.com/items?itemName=Dart-Code.dart-code) | Dart SDK | sim | sim | sim |
| Scala | [`scalameta.metals`](https://marketplace.visualstudio.com/items?itemName=scalameta.metals) | Java ² | sim | sim | sim |
| Lua | [`sumneko.lua`](https://marketplace.visualstudio.com/items?itemName=sumneko.lua) | - | sim | sim | - |
| Elixir | [`JakeBecker.elixir-ls`](https://marketplace.visualstudio.com/items?itemName=JakeBecker.elixir-ls) | Elixir | sim | sim | - |
| Haskell | [`haskell.haskell`](https://marketplace.visualstudio.com/items?itemName=haskell.haskell) | GHCup ² | sim | sim | - |
| R | [`REditorSupport.r`](https://marketplace.visualstudio.com/items?itemName=REditorSupport.r) | R, `languageserver` | sim | sim | - |
| Julia | [`julialang.language-julia`](https://marketplace.visualstudio.com/items?itemName=julialang.language-julia) | Julia | sim | sim | - |
| Perl | [`bscan.perlnavigator`](https://marketplace.visualstudio.com/items?itemName=bscan.perlnavigator) | Perl | sim | - | - |
| Vue | [`Vue.volar`](https://marketplace.visualstudio.com/items?itemName=Vue.volar) | - | sim | sim | - |
| Svelte | [`svelte.svelte-vscode`](https://marketplace.visualstudio.com/items?itemName=svelte.svelte-vscode) | - | sim | sim ³ | - |
| Terraform | [`hashicorp.terraform`](https://marketplace.visualstudio.com/items?itemName=hashicorp.terraform) | - | sim | sim | - |
| Shell script (Bash) | [`mads-hartmann.bash-ide-vscode`](https://marketplace.visualstudio.com/items?itemName=mads-hartmann.bash-ide-vscode) | - | sim | sim | - |
| Zig | [`ziglang.vscode-zig`](https://marketplace.visualstudio.com/items?itemName=ziglang.vscode-zig) | - | sim | sim | - |
| PowerShell | [`ms-vscode.PowerShell`](https://marketplace.visualstudio.com/items?itemName=ms-vscode.PowerShell) | PowerShell | sim | sim | - |
| Ada | [`AdaCore.ada`](https://marketplace.visualstudio.com/items?itemName=AdaCore.ada) | - | sim ⁵ | sim | - |
| HTML | [`pucelle.vscode-css-navigation`](https://marketplace.visualstudio.com/items?itemName=pucelle.vscode-css-navigation) | - | sim ⁶ | sim | - |
| CSS | [`pucelle.vscode-css-navigation`](https://marketplace.visualstudio.com/items?itemName=pucelle.vscode-css-navigation) | - | sim ⁶ | sim | - |

As marcas "sim" foram verificadas no GitHub, no Linux, com o VS Code e a extensão reais, dos dois lados da comparação, num projeto pequeno de cada linguagem. O traço em Implementação quer dizer que isso não se aplica ou não foi testado. O Perl Navigator não encontra referências.

1. No Intelephense, ir para a implementação é um recurso pago.
2. Se nunca usou a extensão neste computador, abra antes um projeto comum da linguagem e espere o `F12` funcionar nele. Na primeira vez ela instala ou prepara o próprio servidor, e a revisão faria isso pelos dois lados ao mesmo tempo, o que falha em um deles.
3. Para achar usos de um arquivo TypeScript dentro de componentes, aceite quando a extensão oferecer ligar o plugin de TypeScript (`svelte.enable-ts-plugin`).
4. Sem um `compile_commands.json` no repositório, o `clangd` só acha referências em arquivos abertos.
5. Dos dois lados, quando cada um tem um único arquivo `.gpr` na pasta principal. Senão, a extensão de Ada carrega só um dos lados.
6. De uma classe no HTML para a regra no CSS, e de `var(--nome)` para onde ela foi definida.

Mais detalhes:

- **C e C++:** o `clangd` também funciona para ir à definição. Sem um `compile_commands.json` no repositório, ele só acha referências em arquivos abertos.
- **C#:** a revisão esconde os arquivos `.sln` e `.slnx` da lista de arquivos do VS Code, para que os projetos dos dois lados sejam carregados. O C# Dev Kit não foi testado.
- **Kotlin:** a extensão antiga, `fwcd.kotlin`, não encontrou nada nos testes. Use a da JetBrains, que pede sua região e a preferência de envio de dados antes de começar.
- **SQL:** você vê as mudanças com cores e comenta normalmente, mas não achamos uma extensão que navegue entre arquivos. A `sqllens`, testada em 28/12/2026, não encontrou a tabela criada em outro arquivo.
- **Outras linguagens** podem funcionar, se a extensão delas aceitar duas cópias do projeto na mesma janela.

## Quando algo não funciona

| O que acontece | O que fazer |
|---|---|
| `F12` não acha nada em nenhum arquivo | Confira se a janela é confiável: **Workspaces: Manage Workspace Trust**. |
| `F12` não acha nada logo depois de abrir | A extensão da linguagem ainda está analisando o projeto. Veja o andamento na barra de status. Em projetos Java grandes, a primeira vez pode levar minutos. |
| Só uma linguagem não navega | Instale a extensão e a ferramenta da tabela acima. Depois, abra **View: Toggle Output** e escolha a extensão na lista para ver o erro. |
| Bibliotecas aparecem como não encontradas | Use **PR Navigator: Install Dependencies...**. |
| A lista de PRs está vazia ou dá erro | Confira se a pasta aberta é um clone de um repositório do github.com e se a sua conta tem acesso a ele. Em organizações com SSO, autorize o VS Code na conta do GitHub. |
| O computador fica lento | A revisão abre duas cópias do projeto e usa cerca do dobro da memória. Feche outras janelas grandes. |

Os erros do PR Navigator ficam em **View: Toggle Output**, na opção **PR Navigator**.

## Publicar no Marketplace

### 1. Confira se o nome continua livre

O Marketplace exige que o nome da extensão e o nome de exibição sejam únicos. Em 28/12/2026, nenhuma extensão usava `pr-navigator` ou "PR Navigator". Procure de novo em [marketplace.visualstudio.com](https://marketplace.visualstudio.com/vscode) antes de publicar. Um nome publicado e removido não pode ser usado outra vez, nem por você.

### 2. Crie o publisher

1. Entre em [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) com uma conta Microsoft.
2. Clique em **Create publisher**.
3. No campo **ID**, use `andreassisrg`, que é o valor de `publisher` no `package.json`. Se escolher outro, troque no `package.json` também. O ID não pode ser mudado depois.

### 3. Envie a primeira versão pelo site

Assim você não precisa criar nenhum token.

1. Confira o projeto, como em [Conferir uma mudança antes de publicar](#conferir-uma-mudança-antes-de-publicar).
2. Gere o pacote com `npm run package`.
3. Instale esse `.vsix` e faça uma revisão de verdade com ele.
4. Na página do publisher, escolha **New extension**, depois **Visual Studio Code**, e envie o `.vsix`.

O Marketplace verifica o pacote antes de mostrá-lo a todos. Depois disso, a extensão aparece na busca do VS Code. No README, troque a seção "Installing" e o aviso de que ela não está no Marketplace.

### 4. Publique as próximas versões

Aumente a versão, porque cada número só pode ser usado uma vez:

```sh
npm version patch   # 0.1.0 vira 0.1.1: correções
npm version minor   # 0.1.0 vira 0.2.0: novidades
git push --follow-tags
```

Depois gere o pacote e envie pelo site: na página do publisher, abra o menu **⋯** da extensão e escolha **Update**.

Se publicar com frequência, o GitHub pode fazer isso por você, sem guardar senha nem token:

1. Na página do publisher, abra **Trusted Publishing** e clique em **Create**. Informe o dono `andreassisrg`, o repositório `pr-navigator` e o arquivo `publish.yml`.
2. Crie `.github/workflows/publish.yml`:

   ```yaml
   name: Publish
   on: workflow_dispatch
   permissions:
     contents: read
     id-token: write
   jobs:
     publish:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
         - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
           with: { node-version: 24 }
         - run: npm ci
         - run: npm run lint
         - run: npm test
         - run: npm run package
         - run: npx vsce publish --oidc --packagePath *.vsix
   ```

3. Para publicar, abra a aba **Actions** no GitHub, escolha **Publish** e clique em **Run workflow**.

Este fluxo segue a documentação da Microsoft, mas ainda não foi usado neste projeto.

> Muitos tutoriais mandam criar um token (PAT) válido para todas as organizações do Azure DevOps. Evite: a Microsoft desativa esse tipo de token em 27 de janeiro de 2027.

### Se precisar voltar atrás

- **Uma versão saiu com defeito:** corrija e publique outra com número maior. É o caminho mais seguro.
- **Quer esconder a extensão:** use **Unpublish** no menu **⋯**.
- **Remove** apaga tudo e não pode ser desfeito. O nome fica bloqueado para sempre.

Fonte: [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), consultada em 26/12/2026.

## Conferir uma mudança antes de publicar

```sh
npm run lint
npm test
npm run test:integration
```

O último comando abre várias janelas do VS Code sozinho e leva pouco mais de um minuto. Para rodar só uma parte, diga qual: `npm run test:integration -- conflicts`. O GitHub repete os três no macOS, no Windows e no Linux a cada push na `main`.

A verificação **Languages** testa a navegação com a extensão real de cada linguagem. Ela roda no GitHub quando muda algo que pode afetá-la. Antes de publicar, rode também à mão, porque as extensões das linguagens mudam sem avisar: aba **Actions**, **Languages**, **Run workflow**.
