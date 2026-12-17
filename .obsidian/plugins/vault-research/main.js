'use strict';
const {Plugin,PluginSettingTab,Setting,ItemView,Notice}=require('obsidian');
const VIEW='vault-research-chat';

function renderInline(parent, text) {
  const pattern = /(`+[^`\n]+`+|!?\[\[[^\[\]\r\n]+\]\]|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[\d+\])/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    parent.appendText(text.slice(offset,match.index));
    const token = match[0];
    const escaped=match.index>0 && text[match.index-1]==='\\';
    if (escaped || token.startsWith('![[')) parent.appendText(token);
    else if (token.startsWith('`')) parent.createEl('code',{text:token.replace(/^`+|`+$/g,'')});
    else if (token.startsWith('[[')) parent.appendText(token);
    else if (token.startsWith('**')) renderInline(parent.createEl('strong'),token.slice(2,-2));
    else if (token.startsWith('*')) renderInline(parent.createEl('em'),token.slice(1,-1));
    else parent.appendText(token);
    offset = match.index + token.length;
  }
  parent.appendText(text.slice(offset));
}
function tableCells(row) {
  // A wikilink alias separator is not a Markdown table column separator.
  return row.trim().replace(/^\||\|$/g,'').split(/\|(?![^\[\]]*\]\])/);
}
function renderAnswer(parent, answer) {
  const lines = answer.split(/\r?\n/);
  let list = null, listType = '', paragraph = null;
  for (let i=0;i<lines.length;i++) {
    const line = lines[i];
    const fence=/^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      list = paragraph = null;
      const code = [];
      const close=new RegExp('^\\s*'+fence[1][0]+'{'+fence[1].length+',}\\s*$');
      while (++i < lines.length && !close.test(lines[i])) code.push(lines[i]);
      parent.createEl('pre').createEl('code',{text:code.join('\n')});
      continue;
    }
    if (!line.trim()) { list = paragraph = null; continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const bullet = /^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/.exec(line);
    if (heading) { list = paragraph = null; renderInline(parent.createEl('h'+Math.min(6,heading[1].length+2)),heading[2]); }
    else if (bullet) {
      paragraph = null;
      const type = bullet[2] ? 'ol' : 'ul';
      if (!list || type !== listType) { list = parent.createEl(type); listType=type; }
      renderInline(list.createEl('li'),bullet[3]);
    } else if (line.trim().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i+1] || '')) {
      list = paragraph = null;
      const table = parent.createDiv({cls:'vault-research-table'}).createEl('table');
      const cells = tableCells;
      const head = table.createEl('thead').createEl('tr');
      for (const cell of cells(line)) renderInline(head.createEl('th'),cell.trim());
      const body = table.createEl('tbody'); i++;
      while (i+1 < lines.length && lines[i+1].trim().startsWith('|')) {
        const row = body.createEl('tr');
        for (const cell of cells(lines[++i])) renderInline(row.createEl('td'),cell.trim());
      }
    } else {
      list = null;
      if (!paragraph) paragraph = parent.createEl('p'); else paragraph.appendText('\n');
      renderInline(paragraph,line);
    }
  }
}

function chatProfiles(app,saved){
  const priorDiscussion=saved.discussionProfile;
  const prior=saved.researchProfile||'chat';
  const defaults=[{id:'chat',name:'Chat',provider:'default'}];
  const legacy=app.loadLocalStorage('ai-engine')?.profiles??app.loadLocalStorage('ai-engine-legacy-profiles');
  saved=saved.inference;
  const items=new Map();
  for(const p of Array.isArray(saved?.profiles)?saved.profiles:[...defaults,...(Array.isArray(legacy)?legacy:[])]){
    if(!p||typeof p.id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,70}$/i.test(p.id))continue;
    if(p.provider&&!['default','colibri','azure'].includes(p.provider))continue;
    if(!saved&&p.id==='importer'&&prior!==p.id&&priorDiscussion!==p.id)continue;
    const {id,name,model,temperature,context,output,timeout,reasoning}=p;
    items.set(id,{id,name:name||id,provider:p.provider||'default',model:model||'',
      temperature:temperature??null,context:context??null,output:output??null,timeout:timeout??null,reasoning:reasoning||'default'});
  }
  const profiles=items.size?[...items.values()]:defaults.map(p=>({...p,model:''}));
  const activeId=saved?.activeId||prior;
  return {activeId:items.has(activeId)?activeId:profiles[0].id,profiles};
}

function engineApi(app) {
  return (app.plugins?.getPlugin?.('ai-engine') || app.plugins?.plugins?.['ai-engine'])?.api;
}

class ChatSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  hide() {
    this.detachManager?.();
    this.detachManager = null;
  }
  display() {
    this.hide();
    const root = this.containerEl;
    root.empty();
    const api = engineApi(this.app);
    if (api?.version !== 2) {
      new Setting(root).setName('Inference profiles').setDesc('Enable AI Engine to configure chat.');
      return;
    }
    this.detachManager = api.renderColibriManager?.(root.createDiv());
    api.renderProfileEditor(root.createDiv(), {
      state: this.plugin.preferences.inference,
      save: () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) leaf.view.pending?.abort();
        this.app.saveLocalStorage('vault-research-settings', this.plugin.preferences);
      }
    });
  }
}

// Keep complete pairs from the current conversation within AI Engine's prompt budget.
function chatMessages(history, question, config) {
  const messages = [{role:'user', content:question}];
  const budget = (config.context || 16384) - Math.max(2048, config.output || 0);
  const cost = m => Buffer.byteLength(JSON.stringify(m), 'utf8') + 1;
  let bytes = 1 + cost(messages[0]);
  for (let i = history.length - 2; i >= 0; i -= 2) {
    bytes += cost(history[i]) + cost(history[i+1]);
    if (Math.ceil(bytes / 2.5) + (messages.length + 2) * 12 + 256 > budget) break;
    messages.unshift(history[i], history[i+1]);
  }
  return messages;
}

function downloadChat(root, turns, version) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const exportedAt = new Date().toISOString();
  const data = {schema:'vault-research.chat-export', schemaVersion:2, pluginVersion:version, exportedAt, turns};
  const blob = new win.Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json;charset=utf-8'});
  const link = doc.createElement('a');
  const url = win.URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = 'vault-research-chat-'+exportedAt.replace(/[:.]/g,'-')+'.json';
    doc.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    win.setTimeout(()=>win.URL.revokeObjectURL(url),60000);
  }
}

class ChatView extends ItemView {
  getViewType() { return VIEW; }
  getDisplayText() { return 'D&D Compendium - Vault Research'; }
  getIcon() { return 'message-square'; }
  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass('vault-research');
    const toolbar = root.createDiv({cls:'vault-research-toolbar'});
    const title = toolbar.createSpan({text:'Chat', cls:'vault-research-title'});
    const save = toolbar.createEl('button',{text:'Export chat',attr:{title:'Download the visible conversation as JSON'}});
    const clear = toolbar.createEl('button',{text:'New chat'});
    const history = root.createDiv({cls:'vault-research-history',attr:{'aria-live':'polite'}});
    const composer = root.createDiv({cls:'vault-research-composer'});
    const input = composer.createEl('textarea',{placeholder:'Message the model',attr:{'aria-label':'Message'}});
    const actions = composer.createDiv({cls:'vault-research-actions'});
    const status = actions.createDiv({cls:'vault-research-status',attr:{role:'status'}});
    const stop = actions.createEl('button',{text:'Stop'});
    const send = actions.createEl('button',{text:'Send',cls:'mod-cta'});
    stop.disabled = true;
    let turns = [], session;
    // Export the entire panel even after older messages fall outside the model context.
    const transcript = [];
    save.disabled = true;
    save.onclick = () => {
      if (this.pending || !transcript.length) return;
      try { downloadChat(root,transcript,this.plugin.manifest.version); }
      catch { status.setText('Could not export this chat.'); }
    };
    const scroll = () => { history.scrollTop = history.scrollHeight; };
    const welcome = () => history.createDiv({cls:'vault-research-welcome',text:'Direct chat with your selected model. No vault access.'});
    let intro = welcome();
    clear.onclick = () => {
      const previous = this.pending;
      this.pending = null;
      previous?.abort();
      turns = [];
      transcript.length = 0;
      save.disabled = true;
      session = undefined;
      history.empty();
      intro = welcome();
      title.setText('Chat');
      status.empty();
      stop.disabled = true;
      send.disabled = false;
      input.value = '';
      input.focus();
    };
    stop.onclick = () => this.pending?.abort();
    const ask = async () => {
      if (this.pending || !input.value.trim()) return;
      const question = input.value;
      let config;
      try {
        const api = engineApi(this.app);
        if (api?.version !== 2) throw Error('Enable AI Engine to use chat.');
        const {profiles,activeId} = this.plugin.preferences.inference;
        const profile = profiles.find(p=>p.id===activeId);
        if (!profile) throw Error('Select a chat profile in settings.');
        config = api.connect({clientId:'vault-research',profile:{...profile}});
      } catch (error) {
        status.setText(error.message || 'Could not connect to AI Engine.');
        return;
      }
      const scope = JSON.stringify([config.scope,config.provider,config.profileId,config.model]);
      if (session !== undefined && scope !== session) {
        turns = [];
        history.createDiv({cls:'vault-research-interrupted',text:'Connection changed. Started a new conversation.'});
      }
      session = scope;
      const messages = chatMessages(turns, question, config);
      const redact = value => (config.redact?.(value) ?? value).replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,'Bearer [redacted]');
      const started = Date.now();
      const entry = {
        id:transcript.length+1, startedAt:new Date(started).toISOString(),
        provider:config.provider, model:redact(config.model || ''), question:redact(question)
      };
      save.disabled = true;
      const controller = this.pending = new AbortController();
      const current = () => this.pending === controller && !controller.signal.aborted;
      intro?.remove();
      intro = null;
      title.setText(config.model || config.profileName || 'Chat');
      history.createDiv({cls:'vault-research-user vault-research-user-text',text:question});
      const message = history.createDiv({cls:'vault-research-message'});
      const reply = message.createDiv({cls:'vault-research-answer'});
      const live = reply.createDiv({cls:'vault-research-stream'});
      input.value = '';
      send.disabled = true;
      stop.disabled = false;
      status.setText('Waiting for model...');
      scroll();
      try {
        const answer = await config.complete(messages, {
          signal:controller.signal,
          onReasoning:() => { if (current()) status.setText('Thinking...'); },
          onContent:chunk => {
            if (!current()) return;
            if (chunk) entry.firstContentMs ??= Date.now()-started;
            const follow = history.scrollHeight - history.scrollTop - history.clientHeight < 60;
            status.setText('Receiving reply...');
            live.appendText(chunk);
            if (follow) scroll();
          }
        });
        if (this.pending !== controller) return;
        controller.signal.throwIfAborted();
        const follow = history.scrollHeight - history.scrollTop - history.clientHeight < 60;
        reply.empty();
        renderAnswer(reply, answer);
        entry.status = 'completed';
        entry.answer = redact(answer);
        turns = [...messages,{role:'assistant',content:answer}];
        status.empty();
        if (follow) scroll();
      } catch (error) {
        if (this.pending !== controller) return;
        const errorText = error.message || 'Request failed.';
        const text = controller.signal.aborted ? 'Stopped' : (config.redact?.(errorText) || errorText);
        entry.status = controller.signal.aborted ? 'stopped' : 'error';
        entry.answer = redact(live.textContent || '');
        if (!controller.signal.aborted) entry.error = redact(text);
        message.createDiv({cls:'vault-research-interrupted',text});
        status.empty();
        if (!input.value) input.value = question;
        scroll();
      } finally {
        if (this.pending === controller) {
          const finished = Date.now();
          entry.finishedAt = new Date(finished).toISOString();
          entry.elapsedMs = finished-started;
          transcript.push(entry);
          save.disabled = false;
          this.pending = null;
          stop.disabled = true;
          send.disabled = false;
        }
      }
    };
    send.onclick = ask;
    input.onkeydown = event => {
      if (!event.isComposing && event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void ask();
      }
    };
  }
  async onClose() {
    this.pending?.abort();
    this.pending = null;
    this.contentEl.empty();
  }
}

module.exports = class VaultResearch extends Plugin {
  onload(){
    const saved=this.app.loadLocalStorage('vault-research-settings')??this.app.loadLocalStorage(VIEW)??{};
    this.preferences={inference:chatProfiles(this.app,saved)};
    this.app.saveLocalStorage('vault-research-settings',this.preferences);
    this.settings=new ChatSettings(this.app,this);
    this.addSettingTab(this.settings);
    this.registerView(VIEW, leaf => {
      const view = new ChatView(leaf);
      view.plugin = this;
      return view;
    });
    let opening = null;
    const open = () => {
      if (opening) return opening;
      opening = (async () => {
        const workspace = this.app.workspace;
        const chats = new Set(workspace.getLeavesOfType(VIEW));
        let leaf = null;
        workspace.iterateRootLeaves(candidate => {
          if (!leaf && chats.has(candidate)) leaf = candidate;
        });
        if (!leaf) {
          leaf = workspace.getLeaf("tab");
          await leaf.setViewState({type:VIEW, active:true});
        }
        await workspace.revealLeaf(leaf);
      })().catch(error => {
        console.error("D&D Compendium — Vault Research: could not open chat", error);
        new Notice("Could not open D&D Compendium — Vault Research in the main workspace.");
      }).finally(() => { opening = null; });
      return opening;
    };
    this.addRibbonIcon("message-square","Open D&D Compendium — Vault Research chat",open);
  }
  onunload() {
    this.settings?.hide();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) leaf.view.pending?.abort();
  }
};
