// Couvertures : ta photo passe avant l'image proposée par Open Library.
const MAX_SIDE = 1600; // pixels : lisible en plein écran, sans prendre trop de place

// Réduit la photo et la convertit en JPEG.
export async function shrinkPhoto(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => (blob ? resolve(blob) : reject(new Error('conversion de la photo impossible'))),
    'image/jpeg', 0.85));
}

const urls = new WeakMap();

// Affiche la couverture dans une balise <img>. Renvoie false s'il n'y en a pas.
export function showCover(img, book, large = false) {
  releaseCover(img);
  img.onerror = () => { img.hidden = true; };
  img.hidden = false;
  if (book.photo) {
    const url = URL.createObjectURL(book.photo);
    urls.set(img, url);
    img.src = url;
    return true;
  }
  const address = book.coverChoice?.url || (!book.coverHidden && book.coverUrl);
  if (address) {
    if (large) {
      // Grande version d'Open Library, sinon retour à la version moyenne.
      img.onerror = () => {
        img.onerror = () => { img.hidden = true; };
        img.src = address;
      };
      img.src = address.replace(/-M\.jpg(?=$|\?)/, '-L.jpg');
    } else {
      img.src = address;
    }
    return true;
  }
  img.hidden = true;
  return false;
}

export function releaseCover(img) {
  const url = urls.get(img);
  if (url) URL.revokeObjectURL(url);
  urls.delete(img);
  img.removeAttribute('src');
}
