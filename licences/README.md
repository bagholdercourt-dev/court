# Licence texts

Some libraries carry copies of other projects inside their own files. The build puts the licence of each copy, with the version that was copied, in the package's THIRD-PARTY-NOTICES.txt. It takes the text from node_modules when that exact version is installed there, and from this folder when it is not. A copy without a text stops the build, and a new copy fails a test until someone has looked at it.
