import CoreImage.CIFilterBuiltins
import PhotlasRecordingCore
import UIKit

extension TimeQRCode {
    /// 画面側の `<img>` にそのまま入れられる画像。白い余白は、画面側で付ける
    var imageDataURL: String? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(content.utf8)
        filter.correctionLevel = "M"
        // 1マス1ピクセルで出てくるので、ぼやけないように大きくする
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 16, y: 16)),
              let image = CIContext().createCGImage(output, from: output.extent),
              let png = UIImage(cgImage: image).pngData()
        else { return nil }
        return "data:image/png;base64,\(png.base64EncodedString())"
    }
}
