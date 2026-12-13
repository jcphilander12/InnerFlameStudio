document.querySelectorAll('button').forEach(el=>el.onclick=()=>window.browserBar.send(el.dataset.action));
window.browserBar.location(url=>document.querySelector('output').textContent=url);
