// Всё про карту и координаты в одном месте.

// Центр Бишкека: карта открывается здесь, если у поля нет точки.
export const BISHKEK_CENTER = [42.8746, 74.5698];
export const DEFAULT_ZOOM = 12;
export const FIELD_ZOOM = 16;

// Координаты считаются заданными, только если это два конечных числа в допустимых границах.
// null, undefined и пустую строку Number() превращает в 0, поэтому их отсеиваем отдельно.
export function hasCoords(lat, lng) {
  const ok = (v, max) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= max;
  return ok(lat, 90) && ok(lng, 180);
}

// Ссылки «Открыть в навигаторе». Порядок координат у сервисов разный:
//   2GIS и Яндекс: долгота,широта; Google: широта,долгота.
export function navigatorLinks(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  return [
    { id: '2gis', label: '2GIS', href: `https://2gis.kg/bishkek/geo/${lo},${la}` },
    { id: 'yandex', label: 'Яндекс Карты', href: `https://yandex.ru/maps/?pt=${lo},${la}&z=17&l=map` },
    { id: 'google', label: 'Google Maps', href: `https://www.google.com/maps/search/?api=1&query=${la},${lo}` },
  ];
}
