// The fade of base.css's .fade button, made with element.animate() as animation libraries do.
const send = document.getElementById('send');
Object.assign(send.style, {color: '#fff', backgroundColor: '#0b57d0'});
send.animate([{backgroundColor: '#ccc'}, {backgroundColor: '#0b57d0'}], {duration: 1500});
