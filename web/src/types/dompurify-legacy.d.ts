// DOMPurify 2.5.9 installed under an alias for very old TV browsers (see scripts/dompurify.js).
declare module 'dompurify-legacy' {
    import DOMPurify from 'dompurify';
    export default DOMPurify;
}
