// The CSV parser expects Node's Buffer, which a browser does not have. The build puts this one inside the browser file.
export { Buffer } from 'buffer/index.js'
