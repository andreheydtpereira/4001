
const firebaseConfig = {
  apiKey: "AIzaSyCEq8AFWDsJTlJgyGxDP0lKHlpwk-kgjqM",
  authDomain: "gestaopendencias-5a5cc.firebaseapp.com",
  projectId: "gestaopendencias-5a5cc",
  storageBucket: "gestaopendencias-5a5cc.firebasestorage.app",
  messagingSenderId: "657893063824",
  appId: "1:657893063824:web:9c5d960c3cd51011ab6c15"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();

const state = {
  view: "dashboard",
  user: null,
  profile: null,
  tasks: [],
  materiais: [],
  users: [],
  plan: null
};

function isGestor(){
  return !!state.profile && ["gestor_global","gestor_setor"].includes(state.profile.role);
}
function isManutentor(){
  return !!state.profile && state.profile.role === "manutentor";
}
function esc(v){ return String(v ?? "").replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

auth.onAuthStateChanged(async (user)=>{
  if(!user){ renderLogin(); return; }

  const doc = await db.collection("users").doc(user.uid).get();
  if(!doc.exists || doc.data().status !== "ativo"){
    await auth.signOut();
    renderLogin("Usuário sem aprovação ativa.");
    return;
  }

  state.user = user;
  state.profile = doc.data();

  bindRealtime();
  bindMenu();
});

function renderLogin(msg=""){
  document.body.innerHTML = `
    <main style="max-width:420px;margin:40px auto;padding:16px">
      <div class="card">
        <h2>Login</h2>
        ${msg ? `<p class="muted">${esc(msg)}</p>` : ""}
        <input id="email" placeholder="Email">
        <input id="senha" type="password" placeholder="Senha">
        <button class="btn" onclick="login()">Entrar</button>
      </div>
      <div class="card" style="margin-top:12px">
        <h3>Cadastro</h3>
        <input id="nome" placeholder="Nome">
        <input id="setor" placeholder="Setor (ex: UPGR)">
        <input id="cadEmail" placeholder="Email">
        <input id="cadSenha" type="password" placeholder="Senha">
        <button class="btn" onclick="registrar()">Cadastrar para aprovação</button>
      </div>
    </main>
  `;
}

async function login(){
  try{
    await auth.signInWithEmailAndPassword(
      document.getElementById("email").value,
      document.getElementById("senha").value
    );
  }catch(e){
    alert("Falha no login: " + e.message);
  }
}

async function registrar(){
  try{
    const nome = document.getElementById("nome").value.trim();
    const setor = document.getElementById("setor").value.trim().toUpperCase();
    const email = document.getElementById("cadEmail").value.trim();
    const senha = document.getElementById("cadSenha").value;

    if(!nome || !setor || !email || !senha){
      alert("Preencha todos os campos.");
      return;
    }

    const cred = await auth.createUserWithEmailAndPassword(email, senha);
    await db.collection("users").doc(cred.user.uid).set({
      nome,
      email,
      role: "pendente",
      status: "pendente",
      setorId: setor,
      setorPrincipalId: setor,
      areaPadrinhoId: "",
      especialidade: ""
    });
    await auth.signOut();
    alert("Cadastro enviado para aprovação do gestor.");
  }catch(e){
    alert("Falha no cadastro: " + e.message);
  }
}

function logout(){ auth.signOut(); }

function bindMenu(){
  document.querySelectorAll(".menu button[data-view]").forEach(btn=>{
    btn.onclick = () => {
      state.view = btn.dataset.view;
      document.querySelectorAll(".menu button[data-view]").forEach(b=>b.classList.remove("active"));
      btn.classList.add("active");
      render();
    };
  });
}

function bindRealtime(){
  const setor = state.profile.setorId || "";

  db.collection("tasks").where("setorId","==",setor)
    .onSnapshot(snap=>{
      state.tasks = snap.docs.map(d=>({id:d.id, ...d.data()}));
      render();
    });

  db.collection("materiais")
    .onSnapshot(snap=>{
      state.materiais = snap.docs.map(d=>({id:d.id, ...d.data()}));
      render();
    });

  db.collection("users").where("setorId","==",setor)
    .onSnapshot(snap=>{
      state.users = snap.docs.map(d=>({id:d.id, ...d.data()}));
      render();
    });
}

function currentTasks(){
  if(isGestor()) return state.tasks;
  return state.tasks.filter(t => !t.responsavelId || t.responsavelId === state.user.uid);
}

function critWeight(v){
  const s = String(v || "").toLowerCase();
  if(s === "alta") return 3;
  if(s === "media" || s === "média") return 2;
  return 1;
}

function statusBadge(v){
  const s = String(v||"").toLowerCase();
  let cls = "low";
  if(s.includes("alta") || s === "parada") cls = "high";
  else if(s.includes("media") || s.includes("média") || s.includes("aguardando")) cls = "medium";
  return `<span class="badge ${cls}">${esc(v||"-")}</span>`;
}

function calcularScore(task, regras){
  let score = 0;
  const tipo = String(task.tipo || "").toLowerCase();
  const status = String(task.status || "").toLowerCase();
  const material = String(task.materialStatus || task.material || "ok").toLowerCase();

  if((regras.prioridades || []).includes("corretiva") && tipo.includes("corretiva")) score += 40;
  if((regras.prioridades || []).includes("preventiva") && tipo.includes("preventiva")) score += 20;
  if(regras.priorizarCriticidadeAlta) score += critWeight(task.criticidade) * 20;
  if(regras.priorizarParadas && status === "parada") score += 60;
  if(regras.ignorarSemMaterial && (material === "faltando" || material === "aguardando_material")) score -= 100;
  if(regras.respeitarPadrinho && task.padrinhoId && task.padrinhoId === task.responsavelId) score += 10;

  return score;
}

function regrasPadrao(){
  return {
    prioridades: ["corretiva","preventiva","qualidade"],
    priorizarCriticidadeAlta: true,
    ignorarSemMaterial: true,
    priorizarParadas: true,
    balancearEquipe: true,
    respeitarPadrinho: false,
    permitirDupla: false
  };
}

function manutentoresAtivos(){
  return state.users.filter(u => u.role === "manutentor" && u.status === "ativo");
}

function gerarProgramacaoReal(){
  const regras = regrasPadrao();
  const equipe = manutentoresAtivos();
  const agenda = {};
  const carga = {};
  equipe.forEach(u => { agenda[u.id] = []; carga[u.id] = 0; });

  const backlog = state.tasks
    .filter(t => String(t.status||"").toLowerCase() !== "concluida")
    .map(t => ({...t, score: calcularScore(t, regras)}))
    .filter(t => !(regras.ignorarSemMaterial && ["faltando","aguardando_material"].includes(String(t.materialStatus || t.material || "").toLowerCase())))
    .sort((a,b) => b.score - a.score || critWeight(b.criticidade) - critWeight(a.criticidade));

  if(!equipe.length){
    return {agenda:{}, carga:{}, backlog};
  }

  backlog.forEach(task => {
    const horas = Number(task.tempo || task.tempoExecucao || 1);
    let escolhido = null;
    let menor = Infinity;

    equipe.forEach(u => {
      if(carga[u.id] + horas <= 8 && carga[u.id] < menor){
        escolhido = u;
        menor = carga[u.id];
      }
    });

    if(escolhido){
      agenda[escolhido.id].push(task);
      carga[escolhido.id] += horas;
    }
  });

  const programadasIds = new Set(Object.values(agenda).flat().map(t => t.id));
  const naoProgramadas = backlog.filter(t => !programadasIds.has(t.id));

  return {agenda, carga, backlog, naoProgramadas, equipe};
}

function dashboardView(){
  const abertas = state.tasks.filter(t => String(t.status||"").toLowerCase() === "aberta").length;
  const concluidas = state.tasks.filter(t => String(t.status||"").toLowerCase() === "concluida").length;
  const criticas = state.tasks.filter(t => String(t.criticidade||"").toLowerCase() === "alta").length;
  const aguardandoMaterial = state.tasks.filter(t => ["faltando","aguardando_material"].includes(String(t.materialStatus || t.material || "").toLowerCase())).length;

  return `
    <div class="grid grid-2">
      <div class="card"><div class="muted">Pendências abertas</div><div class="kpi">${abertas}</div></div>
      <div class="card"><div class="muted">Concluídas</div><div class="kpi">${concluidas}</div></div>
      <div class="card"><div class="muted">Alta criticidade</div><div class="kpi">${criticas}</div></div>
      <div class="card"><div class="muted">Aguardando material</div><div class="kpi">${aguardandoMaterial}</div></div>
    </div>
    <div class="card">
      <h3>Setor atual</h3>
      <div><small class="code">${esc(state.profile.setorId || "-")}</small></div>
    </div>
  `;
}

function tasksView(){
  const lista = isGestor() ? state.tasks : currentTasks();
  return `
    <div class="grid grid-2">
      <div class="card">
        <h2>Nova pendência</h2>
        <input id="titulo" placeholder="Título">
        <div class="row">
          <select id="criticidade">
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </select>
          <select id="tipo">
            <option value="corretiva">Corretiva</option>
            <option value="preventiva">Preventiva</option>
            <option value="melhoria">Melhoria</option>
          </select>
        </div>
        <div class="row">
          <input id="tempo" type="number" min="1" step="0.5" placeholder="Tempo (h)">
          <select id="materialStatus">
            <option value="ok">Material OK</option>
            <option value="aguardando_material">Aguardando material</option>
          </select>
        </div>
        <button class="btn" onclick="addTask()">Salvar pendência</button>
      </div>

      <div class="card">
        <h2>Lista de pendências</h2>
        ${lista.map(t => `
          <div class="list-item">
            <strong>${esc(t.title || "Sem título")}</strong><br>
            ${statusBadge(t.criticidade)} ${statusBadge(t.status)} <span class="muted">${esc(t.tipo || "-")} • ${esc(String(t.tempo || 1))}h</span>
            <div class="row" style="margin-top:8px">
              <button class="ghost" onclick="changeStatus('${t.id}','aberta')">Aberta</button>
              <button class="ghost" onclick="changeStatus('${t.id}','em_atendimento')">Atendimento</button>
              <button class="ghost" onclick="changeStatus('${t.id}','concluida')">Concluir</button>
            </div>
          </div>
        `).join("") || '<div class="muted">Nenhuma pendência.</div>'}
      </div>
    </div>
  `;
}

function materiaisView(){
  return `
    <div class="grid grid-2">
      <div class="card">
        <h2>Novo material</h2>
        ${isGestor() ? `
          <input id="matNome" placeholder="Nome do material">
          <input id="matCategoria" placeholder="Categoria">
          <button class="btn" onclick="addMaterial()">Salvar material</button>
        ` : '<p class="muted">Somente gestor cadastra materiais.</p>'}
      </div>
      <div class="card">
        <h2>Materiais</h2>
        ${state.materiais.map(m => `
          <div class="list-item">
            <strong>${esc(m.nome || "-")}</strong><br>
            <span class="muted">${esc(m.categoria || "Sem categoria")}</span>
          </div>
        `).join("") || '<div class="muted">Nenhum material.</div>'}
      </div>
    </div>
  `;
}

function programacaoView(){
  const {agenda, carga, naoProgramadas, equipe} = gerarProgramacaoReal();
  const visAgenda = isGestor() ? agenda : {[state.user.uid]: agenda[state.user.uid] || []};

  return `
    <div class="grid grid-2">
      ${Object.keys(visAgenda).map(uid => {
        const user = equipe.find(u => u.id === uid) || {nome:"Usuário"};
        return `
          <div class="card">
            <h2>${esc(user.nome)}</h2>
            <div class="muted">Carga do dia: ${esc(String(carga[uid] || 0))}h / 8h</div>
            ${(visAgenda[uid] || []).map(t => `
              <div class="list-item">
                <strong>${esc(t.title)}</strong><br>
                ${statusBadge(t.criticidade)} <span class="muted">${esc(String(t.tempo || 1))}h • score ${esc(String(t.score || 0))}</span>
              </div>
            `).join("") || '<div class="muted">Nenhuma atividade programada.</div>'}
          </div>
        `;
      }).join("")}
      ${isGestor() ? `
        <div class="card">
          <h2>Backlog não programado</h2>
          ${(naoProgramadas || []).map(t => `
            <div class="list-item">
              <strong>${esc(t.title)}</strong><br>
              ${statusBadge(t.criticidade)} <span class="muted">${esc(String(t.tempo || 1))}h</span>
            </div>
          `).join("") || '<div class="muted">Sem backlog fora do dia.</div>'}
        </div>
      ` : ""}
    </div>
  `;
}

function gestorView(){
  if(!isGestor()) return `<div class="card">Acesso restrito.</div>`;

  const pendentesAprovacao = state.users.filter(u => u.status === "pendente");
  const abertas = state.tasks.filter(t => String(t.status||"").toLowerCase() === "aberta").length;
  const emAtendimento = state.tasks.filter(t => String(t.status||"").toLowerCase() === "em_atendimento").length;

  return `
    <div class="grid grid-2">
      <div class="card">
        <h2>Painel gestor</h2>
        <div class="list-item">Pendências abertas: <strong>${abertas}</strong></div>
        <div class="list-item">Em atendimento: <strong>${emAtendimento}</strong></div>
        <div class="list-item">Manutentores ativos: <strong>${manutentoresAtivos().length}</strong></div>
      </div>
      <div class="card">
        <h2>Aprovações</h2>
        ${pendentesAprovacao.map(u => `
          <div class="list-item">
            <strong>${esc(u.nome || u.email || u.id)}</strong><br>
            <span class="muted">${esc(u.setorId || "-")}</span>
            <div class="row" style="margin-top:8px">
              <button class="btn" onclick="aprovar('${u.id}','manutentor')">Aprovar manutentor</button>
              <button class="ghost" onclick="aprovar('${u.id}','gestor_setor')">Aprovar gestor</button>
            </div>
          </div>
        `).join("") || '<div class="muted">Nenhuma aprovação pendente.</div>'}
      </div>
    </div>
  `;
}

function render(){
  const app = document.getElementById("app");
  if(!app) return;

  if(state.view === "dashboard") app.innerHTML = dashboardView();
  if(state.view === "tasks") app.innerHTML = tasksView();
  if(state.view === "materiais") app.innerHTML = materiaisView();
  if(state.view === "programacao") app.innerHTML = programacaoView();
  if(state.view === "gestor") app.innerHTML = gestorView();
}

async function addTask(){
  try{
    const title = document.getElementById("titulo").value.trim();
    const criticidade = document.getElementById("criticidade").value;
    const tipo = document.getElementById("tipo").value;
    const tempo = Number(document.getElementById("tempo").value || 1);
    const materialStatus = document.getElementById("materialStatus").value;

    if(!title){ alert("Informe o título."); return; }

    await db.collection("tasks").add({
      title,
      criticidade,
      tipo,
      tempo,
      materialStatus,
      status: "aberta",
      setorId: state.profile.setorId,
      responsavelId: isManutentor() ? state.user.uid : "",
      createdAt: new Date()
    });
  }catch(e){
    alert("Falha ao criar pendência: " + e.message);
  }
}

async function changeStatus(id, status){
  try{
    await db.collection("tasks").doc(id).update({status});
  }catch(e){
    alert("Falha ao alterar status: " + e.message);
  }
}

async function addMaterial(){
  try{
    if(!isGestor()) return;
    const nome = document.getElementById("matNome").value.trim();
    const categoria = document.getElementById("matCategoria").value.trim();
    if(!nome){ alert("Informe o nome do material."); return; }
    await db.collection("materiais").add({nome, categoria});
  }catch(e){
    alert("Falha ao criar material: " + e.message);
  }
}

async function aprovar(uid, role){
  try{
    if(!isGestor()) return;
    await db.collection("users").doc(uid).update({role, status:"ativo"});
  }catch(e){
    alert("Falha ao aprovar: " + e.message);
  }
}
