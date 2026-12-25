# Licence texts

Some libraries carry copies of other projects inside their own files. The build puts the licence of each copy in the package's THIRD-PARTY-NOTICES.txt. It takes the text from node_modules when the project is installed there, and from this folder when it is not. A copy without a text stops the build.
