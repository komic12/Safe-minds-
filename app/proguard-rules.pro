# Firebase and Android library consumer rules are supplied by their dependencies.
# PdfBox-Android treats JPX support as optional; PDF text extraction does not require it.
-dontwarn com.gemalto.jp2.JP2Decoder
