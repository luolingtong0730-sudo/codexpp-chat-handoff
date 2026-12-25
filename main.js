codexPlus.extension(ctx => {
  const tasks = new Map();
  const action = document.createElement('span');
  const button = document.createElement('button');
  const historyButton = document.createElement('button');
  const popover = document.createElement('div');
  action.style.cssText='display:inline-flex;align-items:center;gap:3px;margin-left:4px;flex:none';
  button.type='button';
  button.className='no-drag';
  button.style.cssText=`display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;flex:none;
    min-height:24px;min-width:92px;padding:2px 9px;border-radius:6px 3px 3px 6px;cursor:pointer;
    font:inherit;font-weight:550;color:light-dark(#076553,#68e3be);background:light-dark(#e0f5ee,#143e36);
    border:1px solid color-mix(in srgb,currentColor 18%,transparent)`;
  historyButton.type='button';
  historyButton.textContent='▾';
  historyButton.title='查看本条对话的交接历史';
  historyButton.setAttribute('aria-label','查看历史交接记录');
  historyButton.style.cssText=`min-height:24px;padding:2px 7px;border-radius:3px 6px 6px 3px;cursor:pointer;
    font:inherit;color:light-dark(#076553,#68e3be);background:light-dark(#e0f5ee,#143e36);
    border:1px solid color-mix(in srgb,currentColor 18%,transparent)`;
  action.append(button,historyButton);
  popover.hidden=true;
  popover.setAttribute('role','dialog');
  popover.setAttribute('aria-label','全部历史交接记录');
  popover.style.cssText=`position:fixed;z-index:2147483000;width:min(420px,calc(100vw - 28px));max-height:min(470px,calc(100vh - 32px));
    overflow:auto;padding:12px;border-radius:12px;color:var(--color-text-primary,CanvasText);
    background:var(--color-token-bg-primary,Canvas);border:1px solid var(--color-token-border-secondary,#888);
    box-shadow:0 12px 36px #0004`;
  document.body.append(popover);
  let fallback;
  let disposed=false;
  let lastId='';

  const getId=()=>{
    const current=codexPlus.currentSession();
    return current&&!current.remote&&current.id===ctx.currentSessionId()?current.id:'';
  };
  function renderHistory(entries) {
    popover.replaceChildren();
    const heading=document.createElement('strong');
    heading.textContent='全部历史交接记录';
    heading.style.display='block';
    heading.style.marginBottom='8px';
    const close=document.createElement('button');
    close.type='button';
    close.textContent='关闭';
    close.style.cssText='float:right;cursor:pointer';
    close.addEventListener('click',()=>{popover.hidden=true;});
    popover.append(close,heading);
    if(!entries.length) {
      const empty=document.createElement('div');
      empty.textContent='还没有生成记录';
      empty.style.padding='18px 6px';
      popover.append(empty);
      return;
    }
    for(const entry of entries) {
      const row=document.createElement('div');
      row.style.cssText='display:flex;align-items:center;gap:8px;padding:9px 2px;border-top:1px solid color-mix(in srgb,CanvasText 12%,transparent)';
      const info=document.createElement('div');
      info.style.cssText='flex:1;min-width:0';
      const title=document.createElement('div');
      title.textContent=entry.title;
      title.style.cssText='overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:550';
      const time=document.createElement('small');
      time.textContent=entry.time;
      time.style.opacity='.72';
      info.append(title,time);
      row.append(info);
      for(const [label,file] of [['交接稿',entry.summary],['历史',entry.history]]) {
        const link=document.createElement('button');
        link.type='button';
        link.textContent=label;
        link.style.cssText='cursor:pointer;white-space:nowrap;padding:5px 8px;border-radius:6px';
        link.disabled=!file;
        link.addEventListener('click',async()=>{
          try { await ctx.backend.call('open',{file}); }
          catch(error) { ctx.toast('打开失败，'+error.message); }
        });
        row.append(link);
      }
      popover.append(row);
    }
  }
  async function refreshHistory() {
    const result=await ctx.backend.call('history',{});
    renderHistory(result.entries);
  }
  function positionPopover() {
    const rect=action.getBoundingClientRect();
    popover.style.right=`${Math.max(14,innerWidth-rect.right)}px`;
    popover.style.bottom=`${Math.max(14,innerHeight-rect.top+6)}px`;
  }
  function sync() {
    if(disposed)return;
    const id=getId();
    if(id!==lastId) {
      lastId=id;
      popover.hidden=true;
      if(id) {
        ctx.backend.call('status',{id}).then(task=>{
          if(disposed||getId()!==id||task.state!=='running')return;
          tasks.set(id,task);
          sync();
          poll(id,task.job);
        }).catch(()=>{});
      }
    }
    const anchor=document.querySelector('.codex-plus-usage-group[data-usage="context"]');
    const parent=anchor||fallback;
    if(parent&&action.parentElement!==parent)parent.append(action);
    const task=tasks.get(id);
    const stages={
      reading:'读取对话',
      saving:'保存对话',
      preparing:'整理记录',
      summarizing:'生成交接',
      checking:'检查格式',
      indexing:'更新索引'
    };
    const progress=task?.progress?` · ${task.progress}`:'';
    button.textContent=task?.state==='running'?`${stages[task.stage]||task.stage}${progress}`:task?.state==='done'?'已完成 ✓':task?.state==='error'?'生成失败':'AI 交接';
    button.dataset.thread=id;
    action.style.display=id?'inline-flex':'none';
    historyButton.setAttribute('aria-expanded',String(!popover.hidden));
    button.disabled=task?.state==='running';
    button.title=task?.state==='running'?`${stages[task.stage]||task.stage}${progress}`:task?.state==='error'?`上次失败：${task.error||''}，点击重试`:task?.state==='done'?'上次已完成，点击重新生成':'生成当前对话交接稿';
  }
  async function poll(id,job) {
    if(disposed)return;
    try {
      const result=await ctx.backend.call('status',{id,job,includeHistory:!popover.hidden});
      const task={...result};
      const labels={
        reading:'读取对话',
        saving:'保存对话',
        preparing:'整理记录',
        summarizing:'生成交接',
        checking:'检查格式',
        indexing:'更新索引'
      };
      task.stage=labels[result.stage]||'生成中';
      tasks.set(id,task);
      sync();
      if(result.state==='running') {
        ctx.setTimeout(()=>poll(id,job),800);
        return;
      }
      if(result.state==='done')ctx.toast('交接稿和历史记录已生成。');
      else ctx.toast('交接失败。'+(result.error||'请检查交接记录。'));
      if(!popover.hidden)renderHistory(result.history);
    } catch(error) {
      tasks.set(id,{job,state:'error',stage:'生成失败',error:error.message});
      ctx.toast('进度查询失败，'+error.message);
      sync();
    }
  }
  ctx.registerSlot({slot:'composer.below',render:({container})=>{
    fallback=container;
    sync();
    return()=>{if(fallback===container)fallback=null;};
  }});
  ctx.listen(historyButton,'click',async event=>{
    event.preventDefault();
    event.stopPropagation();
    if(!event.isTrusted||disposed)return;
    popover.hidden=!popover.hidden;
    if(!popover.hidden) {
      positionPopover();
      try {
        await refreshHistory();
        const task=tasks.get(getId());
        if(task?.state==='error') {
          const error=document.createElement('div');
          error.textContent=`最近一次生成失败：${task.error||'请重试'}`;
          error.style.cssText='padding:8px;background:color-mix(in srgb,#b33 12%,transparent);border-radius:6px;margin-bottom:8px';
          popover.prepend(error);
        }
      } catch(error) {ctx.toast('读取记录失败，'+error.message);}
    }
  });
  ctx.listen(button,'click',async event=>{
    event.preventDefault();
    event.stopPropagation();
    if(!event.isTrusted||disposed)return;
    const id=getId();
    if(!id||id!==button.dataset.thread) {
      sync();
      ctx.toast('对话刚刚切换，请确认后再点一次。');
      return;
    }
    if(tasks.get(id)?.state==='running')return;
    popover.hidden=true;
    tasks.set(id,{state:'running',stage:'启动中',progress:'0%'});
    sync();
    try {
      const {job}=await ctx.backend.call('start',{id});
      tasks.set(id,{state:'running',stage:'准备中',progress:'5%',job});
      sync();
      await poll(id,job);
    } catch(error) {
      tasks.set(id,{state:'error',stage:'生成失败',error:error.message});
      sync();
      ctx.toast('交接启动失败，'+error.message);
    }
  });
  ctx.listen(document,'pointerdown',event=>{
    if(!popover.hidden&&!popover.contains(event.target)&&!action.contains(event.target))popover.hidden=true;
  });
  ctx.effect(()=>{
    const timer=setInterval(sync,500);
    sync();
    return()=>{
      disposed=true;
      clearInterval(timer);
      action.remove();
      popover.remove();
    };
  });
});
