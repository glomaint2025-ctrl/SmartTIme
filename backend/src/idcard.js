// The identity card (NIC) on the sign-up forms of agents and dealer shops: the number and a photo of both sides.
'use strict';
// An old card has 9 digits and V or X, a new one has 12 digits. key = the 12 digits that both cards of one person have.
function readNic(t) {
  const nic = String(t || '').replace(/[\s-]/g, '').toUpperCase();
  const key = /^\d{9}[VX]$/.test(nic) ? `19${nic.slice(0, 5)}0${nic.slice(5, 9)}` : /^(19|20)\d{10}$/.test(nic) ? nic : '';
  const day = Number(key.slice(4, 7)) % 500; // women have 500 more
  return key && day >= 1 && day <= 366 && Number(key.slice(4, 7)) <= 866 ? { nic, key } : null;
}
// Reads the card from a form. askNic = what to say when the number is wrong.
function readCard(body, bad, askNic) {
  const n = readNic(body.nic);
  if (!n) throw bad(askNic);
  const photo = (v, side) => {
    if (!v) throw bad(`Please add a photo of the ${side} of the NIC`);
    const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
    const buf = m && Buffer.from(m[2], 'base64');
    const real = m && ((m[1] === 'png' && buf[0] === 0x89 && buf[1] === 0x50) || (m[1] === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8) || (m[1] === 'webp' && buf.toString('ascii', 8, 12) === 'WEBP'));
    if (!real) throw bad('The photos of the NIC must be JPG, PNG or WebP');
    if (buf.length > 1024 * 1024) throw bad('A photo of the NIC is too large (max 1 MB)');
    return String(v);
  };
  return { ...n, front: photo(body.id_front, 'front'), back: photo(body.id_back, 'back') };
}

module.exports = { readCard };
