import { CommonTagMapper } from '../common/GenericTagMapper.js';
/**
 * RIFF Info Tags; part of the EXIF 2.3
 * Ref: http://owl.phy.queensu.ca/~phil/exiftool/TagNames/RIFF.html#Info
 */
export const riffInfoTagMap = {
    IART: 'artist', // Artist
    ICRD: 'date', // DateCreated
    'bext.originationDate': 'recordingDate', // Broadcast Audio Extension
    INAM: 'title', // Title
    TITL: 'title',
    IPRD: 'album', // Product
    ITRK: 'trackNumber',
    IPRT: 'trackNumber', // Additional tag for track index
    COMM: 'comments', // Comments
    ICMT: 'comments', // Country
    ICOP: 'copyright',
    ICNT: 'releaseCountry',
    GNRE: 'genres', // Genre
    IWRI: 'writers', // WrittenBy
    RATE: 'rating',
    YEAR: 'year',
    ISFT: 'encodedBy', // Software
    CODE: 'encodedBy', // EncodedBy
    TURL: 'website', // URL,
    IGNR: 'genres', // Genre
    IENG: 'engineers', // Engineer
    ITCH: 'technicians', // Technician
    IMED: 'media', // Original Media
    IRPD: 'album' // Product, where the file was intended for
};
export class RiffInfoTagMapper extends CommonTagMapper {
    constructor() {
        super(['exif'], riffInfoTagMap);
    }
}
