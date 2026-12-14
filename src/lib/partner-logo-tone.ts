// How a partner logo is toned on the dark background, the same in the «Sponsori» block and the homepage strip:
// «Balts uz tumša fona» draws the logo white (a dark logo would vanish), the others keep their lights and darks in grey.
export const partnerLogoToneClass = (needsWhite: boolean) => (needsWhite ? "brightness-0 invert" : "grayscale");
