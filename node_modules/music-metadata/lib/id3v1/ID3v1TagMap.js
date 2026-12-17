import { CommonTagMapper } from '../common/GenericTagMapper.js';
/**
 * ID3v1 tag mappings
 */
const id3v1TagMap = {
    title: 'title',
    artist: 'artist',
    album: 'album',
    year: 'year',
    comment: 'comments',
    track: 'trackNumber',
    genre: 'genres'
};
export class ID3v1TagMapper extends CommonTagMapper {
    constructor() {
        super(['ID3v1'], id3v1TagMap);
    }
}
